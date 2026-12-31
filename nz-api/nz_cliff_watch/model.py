"""Calculate tax and benefits for both scenarios in one household request."""

import math
from dataclasses import dataclass, replace
from fractions import Fraction
from typing import TYPE_CHECKING

import numpy as np
from policyengine_core.simulations import Simulation
from policyengine_nz import NewZealandTaxBenefitSystem

from .childcare import (
    CareYear,
    annual_payments,
    exact,
    quarterly_fees,
    weekly_hours_by_half,
    work_hours,
)
from .config import BENEFITS, CHILDCARE_EXEMPTION, PERIOD, WINTER_WEEKS

if TYPE_CHECKING:
    from .calculator import HouseholdInput


@dataclass(frozen=True)
class Scenario:
    amounts: dict[str, np.ndarray]
    childcare: list[CareYear] | None


def tax_system():
    """The New Zealand model, storing amounts in 64 bits.

    policyengine-core stores them in 32, about seven digits. That loses cents from ordinary yearly
    amounts. policyengine-nz still rounds some Working for Families steps to 32: see the README.
    """
    system = NewZealandTaxBenefitSystem()
    for variable in system.variables.values():
        if variable.dtype == np.float32:
            variable.dtype = np.float64
    return system


def whole_dollars(income):
    """Income for a main benefit's income test, without its cents.

    MSD drops the cents once, from the income for the whole period a benefit is assessed over:
    Social Security Regulations 2018, reg 205 and Schedule 6.
    - Jobseeker Support: each week. MSD counts $390.53 as $390:
      https://map.workandincome.govt.nz/map/income-support/main-benefits/jobseeker-support/changes-and-reviews-jobseeker-support/examples-of-income-assessment-01.html
    - Sole Parent Support: 52 weeks. MSD has no example with cents for it, so this follows the one for
      NZ Super, which counts $8,048.08 over the limit as $8,048:
      https://map.workandincome.govt.nz/map/income-support/main-benefits/new-zealand-superannuation/changes-and-reviews-new-zealand-superannuation/example-of-due-paid-assessment-over-27-september-2-01.html
    The yearly limits are whole dollars, so it makes no difference whether they come off first.

    `income` is an exact fraction, except that the engine rounds a subsidy after about 15 digits.
    Rounding to 9 decimals removes that error. It can't reach the next dollar: with the inputs
    HouseholdInput accepts, an income short of a whole dollar is short by at least $0.000001.
    """
    return math.floor(round(income, 9))


def family_work_hours(h, pay):
    """Both adults' weekly hours, for the 20 or 30 hours the Minimum Family Tax Credit needs.

    Add them exactly, since a sum of rounded hours can come to just under 30.
    """
    return float(min(work_hours(h, pay) + exact(h.partner_hours), 168))


def situation(household, wages, benefit, fees=None, exempt=None, grant=None):
    """Core preserves insertion order. Each block is adults first, then children.

    `grant` sets the year's main benefit, for when the two halves of the year pay different amounts.
    """
    h = household
    data = {entity.plural: {} for entity in NewZealandTaxBenefitSystem.entities}
    couple = len(h.adult_ages) == 2
    jobseeker = benefit == "jobseeker_support"
    sole = benefit == "sole_parent_support"
    exempt = [0] * len(wages) if exempt is None else exempt

    for i, pay in enumerate(wages):
        group = f"unit{i}"
        adults = [f"a{i}_{j}" for j in range(len(h.adult_ages))]
        children = [f"c{i}_{j}" for j in range(len(h.child_ages))]
        for j, person in enumerate(adults):
            first = j == 0
            inputs = {
                "age": h.adult_ages[j],
                "has_partner": couple,
                "employment_income": pay if first else h.partner_wages,
                # The credit adds up the adults' hours, so adult 1 carries the total.
                "mftc_paye_hours_per_week": family_work_hours(h, pay) if first else 0,
                "receiving_jobseeker_support": first and jobseeker,
                "receiving_sole_parent_support": first and sole,
                "is_sole_parent": first
                and (sole or (jobseeker and not couple and bool(children))),
                "in_work_tax_credit_excluded_payment": first and sole,
                "mftc_excluded_payment": first and sole,
                "winter_energy_payment_receiving_other_qualifying_benefit": first
                and sole,
                "familyboost_partner_is_claimant": not first,
            }
            if first:
                if sole:
                    # Drop the cents of the year, after the pay ignored for childcare.
                    inputs["sole_parent_support_weekly_assessable_income"] = (
                        whole_dollars(pay - 52 * exempt[i]) / 52
                    )
                if fees is not None:
                    for q, amount in enumerate(fees[i], 1):
                        inputs[f"familyboost_ece_fees_q{q}"] = amount
                inputs.update(
                    accommodation_supplement_area=h.area,
                    accommodation_supplement_weekly_costs=h.weekly_rent,
                    accommodation_supplement_cash_assets=h.cash_assets,
                    accommodation_supplement_beneficiary_status="BENEFICIARY"
                    if sole
                    else "AUTOMATIC",
                )
                if grant is not None:
                    inputs[benefit] = grant[i]
            data["people"][person] = {key: {PERIOD: val} for key, val in inputs.items()}
        for person, age in zip(children, h.child_ages):
            data["people"][person] = {"age": {PERIOD: age}}
        data["households"][group] = {"members": adults + children}
        data["benefit_units"][group] = {
            "adults": adults,
            "children": children,
            # Drop the cents of each week.
            "jobseeker_weekly_assessable_income": {
                PERIOD: whole_dollars(
                    Fraction(pay + int(h.partner_wages), 52)
                    - (exempt[i] if jobseeker else 0)
                )
            },
        }
        data["families"][group] = {"parents": adults, "children": children}
        data["tax_units"][group] = {
            "primaries": adults[:1],
            "spouses": adults[1:],
            "dependents": children,
        }
    return data


FAMILY_LINES = (
    "family_tax_credit",
    "in_work_tax_credit",
    "minimum_family_tax_credit",
    "best_start",
)


def weekly_income(wages, partner_wages, lines, benefit_tax):
    """Regulation 20. Use both adults' unrounded amounts before income tax."""
    return (
        np.asarray(wages, dtype=float)
        + partner_wages
        + lines["jobseeker_support"]
        + lines["sole_parent_support"]
        + benefit_tax
    ) / 52


def _simulate(system, household, wages, benefit, **claim):
    h = household
    sim = Simulation(
        tax_benefit_system=system,
        situation=situation(h, wages, benefit, **claim),
    )
    n = len(wages)

    def values(name):
        return np.asarray(sim.calculate(name, PERIOD), dtype=np.float64).reshape(n, -1)

    def adults(name):
        return values(name)[:, : len(h.adult_ages)]

    # These payments are net cash. MSD pays both gross-ups on top. Both
    # gross-ups are included in taxable_income, before the independent credit.
    js_tax = adults("jobseeker_support_tax")
    sps_tax = adults("sole_parent_support_tax")
    tax = adults("income_tax_after_credits") - js_tax - sps_tax
    lines = {
        "income_tax": tax.sum(axis=1),
        "acc_earners_levy": adults("acc_earners_levy").sum(axis=1),
    }
    for name in BENEFITS:
        if name in ("childcare_subsidy", "familyboost_tax_credit"):
            continue
        if name in FAMILY_LINES or name == "accommodation_supplement":
            lines[name] = values(name)[:, 0]
        elif name == "winter_energy_payment":
            # Each weekly instalment is rounded up to a cent: Social Security Act 2018, s 74(3).
            weekly = adults("winter_energy_payment_weekly_instalment").sum(axis=1)
            lines[name] = WINTER_WEEKS * weekly
        else:
            # Includes the automatic share paid to a linked Jobseeker partner.
            lines[name] = adults(name).sum(axis=1)
    income = None
    if any(h.childcare_hours):
        income = weekly_income(
            wages, h.partner_wages, lines, (js_tax + sps_tax).sum(axis=1)
        )
    return lines, income


def _familyboost(system, h, wages, benefit, fees, claim):
    sim = Simulation(
        tax_benefit_system=system,
        situation=situation(h, wages, benefit, fees, **claim),
    )
    credit = np.asarray(
        sim.calculate("familyboost_tax_credit", PERIOD), dtype=np.float64
    )
    return credit.reshape(len(wages), -1)[:, : len(h.adult_ages)].sum(axis=1)


def childcare_exemption(h, wages, payments):
    """Weekly pay a sole parent's benefit ignores because it goes on childcare.

    Social Security Act 2018, Schedule 4, Part 1 clause 5 and Part 2 clause 2. MSD applies
    the lesser of $20 and the week's childcare cost that a subsidy does not cover, in weeks
    the parent works:
    https://map.workandincome.govt.nz/map/income-support/main-benefits/sole-parent-support/childcare-cost-income-exemption-01.html
    A baby starts care half way through the year, so April to September and October to March
    come back separately. The higher benefit can't change the subsidy: a sole parent's benefit ends
    by $977 of weekly pay, below the subsidy's first income limit of $1,131.
    """
    older_hours, all_hours = weekly_hours_by_half(h)

    def half(hours, care, pay):
        if care is None:  # No child is in care in this half
            return 0
        uncovered = hours * exact(h.childcare_hourly_fee) - Fraction(care.payment)
        return max(0, min(CHILDCARE_EXEMPTION, uncovered, Fraction(pay, 52)))

    first = [half(older_hours, y.first_half, pay) for pay, y in zip(wages, payments)]
    second = [half(all_hours, y.second_half, pay) for pay, y in zip(wages, payments)]
    return first, second


def is_paid(annual):
    """Whether a main benefit counts as paid: it must round to at least a cent a year, as `cents` does.

    The income tests drop cents, so the last payment before a benefit ends is worth more than that: 54
    cents a year for Sole Parent Support. Anything smaller is a rounding error, so the household counts
    as off the benefit.
    """
    return np.round(annual, 8) >= 0.005


def claim_for_year(system, h, wages, benefit, exempt):
    """The main benefit for the year, from the pay ignored for childcare in each half.

    The income test runs on each half, since an average can fall on the wrong side of a threshold. For
    Sole Parent Support, each half's income counts at its yearly rate. The year's tax and credits then
    use what both halves pay.

    If only one half pays, that's at most $14 a week for 26 weeks. Claiming it would cost the In-Work Tax
    Credit for those weeks, which is far more, so the household counts as off the benefit all year.
    """
    first, second = exempt
    if first == second:
        return {"exempt": first}
    halves = [
        _simulate(system, h, wages, benefit, exempt=pay)[0][benefit] for pay in exempt
    ]
    both = is_paid(np.minimum(*halves))
    return {"grant": np.where(both, np.mean(halves, axis=0), 0)}


def before_birth(h, benefit):
    """The same household from April to September, without its baby or the baby's care."""
    older = [
        (age, hours) for age, hours in zip(h.child_ages, h.childcare_hours) if age > 0
    ]
    care = [hours for _, hours in older]
    return replace(
        h,
        benefit=benefit,
        child_ages=[age for age, _ in older],
        childcare_hours=care,
        childcare_hourly_fee=h.childcare_hourly_fee if any(care) else 0,
    )


def baby_from_october(system, h, wages, benefit, lines, **claim):
    """Count a baby for the Accommodation Supplement only from birth, as the tax credits do.

    A birth changes the supplement from the day it happens:
    https://map.workandincome.govt.nz/map/income-support/extra-help/accommodation-supplement/changes-and-reviews-accommodation-supplement/change-in-family-circumstances-01.html
    HouseholdInput refuses a main benefit if the birth would change it.

    `claim` holds the pay ignored for childcare from April to September. It can keep a parent on
    the benefit at pay that would otherwise end it, and the supplement ignores a beneficiary's pay.
    """
    if 0 not in h.child_ages:
        return
    before, _ = _simulate(system, before_birth(h, benefit), wages, benefit, **claim)
    lines["accommodation_supplement"] = (
        lines["accommodation_supplement"] + before["accommodation_supplement"]
    ) / 2


def calculate_benefits(
    household: "HouseholdInput", wages: list[int]
) -> dict[str, Scenario]:
    """Keep the Core system, simulations and results local to this request."""
    system = tax_system()
    scenarios = {
        name: _simulate(system, household, wages, name)
        for name in dict.fromkeys(("none", household.benefit))
    }
    payments = {}
    benefit = household.benefit
    claim, before_october = {}, {}
    if any(household.childcare_hours):
        incomes = {name: income for name, (_, income) in scenarios.items()}
        payments = annual_payments(household, wages, incomes)
        if benefit != "none" and len(household.adult_ages) == 1:
            exempt = childcare_exemption(household, wages, payments[benefit])
            claim = claim_for_year(system, household, wages, benefit, exempt)
            before_october = {"exempt": exempt[0]}
            scenarios[benefit] = _simulate(system, household, wages, benefit, **claim)

    results = {}
    for name, (lines, _) in scenarios.items():
        baby_from_october(
            system,
            household,
            wages,
            name,
            lines,
            **(before_october if name == benefit else {}),
        )
        years = payments.get(name)
        if years is not None:
            lines["childcare_subsidy"] = np.array([year.annual for year in years])
            remaining = quarterly_fees(household, years)
            lines["familyboost_tax_credit"] = _familyboost(
                system,
                household,
                wages,
                name,
                remaining,
                claim if name == benefit else {},
            )
        else:
            lines["childcare_subsidy"] = np.zeros(len(wages))
            lines["familyboost_tax_credit"] = np.zeros(len(wages))
        results[name] = Scenario(lines, years)
    return results
