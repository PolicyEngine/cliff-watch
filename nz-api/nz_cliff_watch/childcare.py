"""Supply family facts to Axiom. Only its weekly payments enter household income."""

import hashlib
import json
import logging
import math
import os
import platform
import subprocess
import time
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
ARTIFACT = HERE / "childcare.compiled.json"
RECEIPT = HERE / "childcare.receipt.json"
DEFAULT_ENGINE = HERE / "bin" / "axiom-rules-engine"
REVISION = "7ec7e7c85572564649d4687dd6e8df6f09af5474"
# When the last batch must finish, which leaves the rest of the 60 seconds for tax.
ENGINE_SECONDS = 45
BATCH = 1_000  # Each case returns about 12 kB, most of it explanation
MODULE = "nz/regulations/social_security/childcare_assistance/core.yaml"

PREFIX = "nz:regulations/social_security/childcare_assistance/core#"
PAYMENT = PREFIX + "childcare_subsidy_weekly_payment"
RATE = PREFIX + "childcare_assistance_hourly_rate_after_fee_cap"
SCHEDULE_RATE = PREFIX + "childcare_assistance_schedule_2_hourly_rate_before_fee_cap"
INTERVAL = {"start": "2026-04-01", "end": "2027-03-31"}
WEEKS_PER_HALF = 26
TAX_YEAR = dict(INTERVAL, period_kind="tax_year")


class ChildcareError(RuntimeError):
    pass


class EngineUnverified(RuntimeError):
    """The deployment is broken. The household isn't at fault, and visitors can't fix it."""


class ChildcareTimeout(ChildcareError):
    """The Axiom subprocess reached its wall-clock limit."""


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verified_engine():
    target = f"{platform.system()}-{platform.machine()}"
    # A Rosetta Python can launch the native Apple Silicon executable.
    if target == "Darwin-x86_64" and "NZ_AXIOM_ENGINE" in os.environ:
        target = "Darwin-arm64"
    try:
        engine = Path(os.environ.get("NZ_AXIOM_ENGINE", DEFAULT_ENGINE)).resolve()
        receipt = json.loads(RECEIPT.read_bytes())
        if (
            receipt["rulespec_commit"] == REVISION
            and receipt["module"] == MODULE
            and sha256(ARTIFACT) == receipt["compiled_sha256"]
            and sha256(engine) == receipt["engine_sha256"][target]
            and os.access(engine, os.X_OK)
        ):
            return engine
    except (OSError, ValueError, TypeError, KeyError):
        pass
    raise EngineUnverified(
        "Cannot verify the Childcare Subsidy rules and engine. Check the receipt and NZ_AXIOM_ENGINE."
    )


# Keep households without paid care available if startup verification fails.
try:
    verified_engine()
except EngineUnverified as error:
    logging.getLogger(__name__).warning("%s", error)


def exact(value):
    """The decimal someone entered, such as 10.2, without binary rounding."""
    return Fraction(str(value))


def work_hours(h, pay):
    """Adult 1's weekly hours at this pay."""
    return Fraction(pay, 52) / exact(h.hourly_wage)


def facts(h, pay, income, age, paid, dependents):
    """What one child's subsidy depends on.

    MSD can round weekly hours up to a whole hour, so round both work and care. A couple gets the
    hours of the parent who works fewer, which is what MSD's staff guide says.
    Care: https://map.workandincome.govt.nz/map/income-support/extra-help/childcare-assistance-programme/rounding-of-hours-01.html
    Work: MSD's 2020 learner guide on childcare assistance, page 10
    https://www.msd.govt.nz/documents/about-msd-and-our-work/publications-resources/official-information-responses/2022/june/29062022-information-relating-to-centralised-services-childcare-unit-regarding-childcare-subsidy-and-oscar-subsidy-cca-foundations-guide-for-learners-.pdf
    """
    couple = len(h.adult_ages) == 2
    work = work_hours(h, pay)
    if couple:
        work = min(work, exact(h.partner_hours))
    work, paid = math.ceil(work), math.ceil(paid)
    active = work >= 9
    assistance = {
        "household_income_before_tax": income,
        "dependent_children_count": dependents,
        "child_age_years": age,
        "child_attending_school": False,
        "child_is_dependent_child": True,
        "child_disability_allowance_payable": False,
        "caregiver_is_principal_or_temporary_ob_or_ucb": True,
        "child_has_no_other_caregiver": not couple,
        "other_caregiver_engaged_in_approved_activity": couple and active,
        "other_caregiver_cannot_care_for_good_reason": False,
        "caregiver_engaged_in_approved_activity": active,
        "caregiver_travelling_to_approved_activity": False,
        "caregiver_in_shift_employment_period": False,
        "caregiver_travelling_for_shift_employment": False,
        "caregiver_also_cares_for_other_child_in_hospital_or_with_disability_allowance": False,
        "caregiver_has_serious_disability_or_illness_certificate": False,
        "caregiver_needs_childcare_hours_per_week": 0,
        "programme_participation_hours_per_week": paid,
        "requested_hours_per_week": min(paid, work) if active else paid,
        "stated_actual_hourly_fee": h.childcare_hourly_fee,
        "periodic_flat_fee_payable": False,
        "periodic_flat_fee": 0,
        "flat_fee_enrolled_hours": 0,
        "third_party_flat_fee_payment": 0,
        "third_party_hourly_fee_payment": 0,
        "regulation_28_absence_applies": False,
        "placekeeping_hourly_fee": 0,
        "other_government_funding_purchases_childcare_hour": False,
        "other_government_funding_amount_per_hour": 0,
        "home_based_top_up_exception_applies": False,
    }
    return {
        **{"childcare_assistance_" + name: value for name, value in assistance.items()},
        "childcare_subsidy_granted_for_child": True,
        "childcare_subsidy_child_days_after_fifth_birthday": 0,
        "childcare_subsidy_cohort_entry_intended": False,
        "childcare_subsidy_cohort_entry_eligibility_period_active": False,
        "oscar_subsidy_granted_for_child": False,
    }


def scalar(value):
    if isinstance(value, bool):
        return {"kind": "bool", "value": value}
    if isinstance(value, int):
        return {"kind": "integer", "value": value}
    return {"kind": "decimal", "value": format(Decimal(repr(float(value))), "f")}


def run_cases(cases, deadline):
    engine = verified_engine()
    inputs, queries = [], []
    for key, case in cases.items():
        inputs.extend(
            {
                "name": PREFIX + "input." + name,
                "entity": "Person",
                "entity_id": key,
                "interval": INTERVAL,
                "value": scalar(value),
            }
            for name, value in case.items()
        )
        queries.append(
            {
                "entity_id": key,
                "period": TAX_YEAR,
                "outputs": [PAYMENT, RATE, SCHEDULE_RATE],
            }
        )
    request = {
        "mode": "explain",
        "dataset": {"inputs": inputs, "relations": []},
        "queries": queries,
    }
    body = json.dumps(request, allow_nan=False).encode()
    seconds = deadline - time.monotonic()
    if seconds <= 0:
        raise ChildcareTimeout("The Childcare Subsidy engine timed out.")
    try:
        raw = subprocess.check_output(
            [engine, "run-compiled", "--artifact", ARTIFACT],
            input=body,
            stderr=subprocess.PIPE,
            timeout=seconds,
            env={"RAYON_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"},
        )
        return json.loads(raw)
    except subprocess.TimeoutExpired as exc:
        raise ChildcareTimeout("The Childcare Subsidy engine timed out.") from exc
    except OSError as exc:
        raise RuntimeError("The Childcare Subsidy engine could not start.") from exc
    except (ValueError, subprocess.SubprocessError) as exc:
        if isinstance(exc, subprocess.CalledProcessError) and exc.returncode < 0:
            raise RuntimeError(
                "The Childcare Subsidy engine stopped unexpectedly."
            ) from exc
        raise ChildcareError(
            "The Childcare Subsidy engine could not calculate this household."
        ) from exc


def amount(outputs, name):
    output = outputs[name]
    value = Decimal(str(output["value"]["value"]))
    if (
        output["kind"] != "scalar"
        or output["unit"] != "NZD"
        or not value.is_finite()
        or value < 0
    ):
        raise ValueError("Invalid amount")
    return value


@dataclass(frozen=True)
class WeeklyCare:
    payment: Decimal
    rate: Decimal
    capped: bool


@dataclass(frozen=True)
class CareYear:
    first_half: WeeklyCare | None
    second_half: WeeklyCare

    @property
    def annual(self):
        first = self.first_half.payment if self.first_half else 0
        return float(WEEKS_PER_HALF * (first + self.second_half.payment))


def weekly_care(cases):
    """Ask the engine in batches, which keeps its explanations out of memory."""
    results = {}
    deadline = time.monotonic() + ENGINE_SECONDS
    keys = list(cases)
    for start in range(0, len(keys), BATCH):
        batch = {key: cases[key] for key in keys[start : start + BATCH]}
        response = run_cases(batch, deadline)
        try:
            if response["metadata"]["actual_mode"] != "explain":
                raise ValueError("Wrong mode")
            seen = set()
            for row in response["results"]:
                key = row["entity_id"]
                if key not in batch or key in seen or row["period"] != TAX_YEAR:
                    raise ValueError("Unexpected case")
                seen.add(key)
                outputs = row["outputs"]
                rate = amount(outputs, RATE)
                results[key] = WeeklyCare(
                    amount(outputs, PAYMENT),
                    rate,
                    rate < amount(outputs, SCHEDULE_RATE),
                )
            if seen != batch.keys():
                raise ValueError("Missing case")
        except (KeyError, TypeError, ValueError, InvalidOperation) as exc:
            raise ChildcareError(
                "Invalid or incomplete Childcare Subsidy results."
            ) from exc
    return results


def annual_payments(h, wages, incomes):
    """Cover both lines, all pay points and both dependent counts."""
    paid = [j for j, hours in enumerate(h.childcare_hours) if hours]
    older = [j for j in paid if h.child_ages[j] > 0]
    dependents = len(h.child_ages)
    babies = h.child_ages.count(0)
    cases = {}
    for line, weekly in incomes.items():
        for i, (pay, income) in enumerate(zip(wages, weekly, strict=True)):
            for j in paid:
                args = h, pay, income, h.child_ages[j], h.childcare_hours[j]
                cases[f"{line}:{i}:{j}"] = facts(*args, dependents)
                if babies and h.child_ages[j] > 0:
                    cases[f"{line}:{i}:{j}:before"] = facts(*args, dependents - babies)

    # Many cases repeat: once a benefit has ended, both lines have the same income.
    names = {}
    unique = {}
    for key, case in cases.items():
        names[key] = unique.setdefault(tuple(case.items()), key)
    results = weekly_care({key: cases[key] for key in unique.values()})

    # Hours are rounded up, so without this limit a low fee could be paid for more than its hours.
    fee = Decimal(str(h.childcare_hourly_fee))
    fees = {j: fee * Decimal(str(h.childcare_hours[j])) for j in paid}

    def combine(line, i, children, suffix=""):
        # Within each half, children share income, dependent count and fee.
        rows = {j: results[names[f"{line}:{i}:{j}{suffix}"]] for j in children}
        care = rows[children[0]]
        payment = sum(min(row.payment, fees[j]) for j, row in rows.items())
        return WeeklyCare(payment, care.rate, care.capped)

    totals = {}
    for line in incomes:
        totals[line] = []
        for i in range(len(wages)):
            second = combine(line, i, paid)
            first = second
            if babies:
                first = combine(line, i, older, ":before") if older else None
            totals[line].append(CareYear(first, second))
    return totals


def weekly_hours_by_half(h):
    """Babies enter care in October, half way through the tax year."""
    hours = [exact(each) for each in h.childcare_hours]
    older = [each for age, each in zip(h.child_ages, hours) if age > 0]
    return sum(older), sum(hours)


def quarterly_fees(h, payments):
    """Use the applicable Axiom payment for each 13-week quarter."""
    older_hours, all_hours = weekly_hours_by_half(h)

    def net(hours, care):
        return (
            13 * max(0, hours * h.childcare_hourly_fee - float(care.payment))
            if care
            else 0
        )

    fees = []
    for year in payments:
        first = net(older_hours, year.first_half)
        second = net(all_hours, year.second_half)
        fees.append((first, first, second, second))
    return fees
