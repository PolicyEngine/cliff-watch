"""Independent Schedule 2 oracle and integration checks for synthetic households."""

import json
import math
import subprocess
from bisect import bisect_right
from dataclasses import asdict, replace
from fractions import Fraction
from pathlib import Path

import numpy as np
import pytest
from policyengine_core.simulations import Simulation

from api._shared import series
from nz_cliff_watch import childcare, model
from nz_cliff_watch.calculator import HouseholdInput, calculate_points
from nz_cliff_watch.config import BENEFITS, PERIOD
from nz_cliff_watch.model import situation, tax_system
from tests.families import EXAMPLE, PARTNERS, THREE, TWO
from tests.test_api import http_response
from tests.test_calculator import direct

# Social Security Regulations 2018, Schedule 2, from 1 April 2026.
LIMITS = {
    1: [1131, 2060, 2232, 2404],
    2: [1301, 2370, 2557, 2748],
    3: [1457, 2644, 2868, 3091],
}
RATES = [6.72, 5.36, 3.75, 2.09, 0]


@pytest.mark.parametrize("h", [EXAMPLE, TWO, THREE, PARTNERS])
def test_schedule_2_every_step_and_either_side_of_limits(h, monkeypatch):
    limits = LIMITS[min(3, len(h.child_ages))]
    edges = [52 * limit - h.partner_wages for limit in limits]
    wages = sorted(
        set(range(0, max(120000, edges[-1]) + 1, 500))
        | {edge + offset for edge in edges for offset in (-1, 0, 1)}
    )
    calls = []
    run = childcare.run_cases

    def record(cases, seconds):
        calls.append(len(cases))
        return run(cases, seconds)

    monkeypatch.setattr(childcare, "run_cases", record)
    points = calculate_points(h, wages)
    # Both lines share a case wherever their income is the same.
    asked = 2 * len(wages) * sum(bool(paid) for paid in h.childcare_hours)
    assert 0 < sum(calls) < asked
    assert max(calls) <= childcare.BATCH
    for line, benefit in (("receiving", h.benefit), ("without_benefit", "none")):
        # Read the four gross income components afresh, including both partners.
        sim = Simulation(
            tax_benefit_system=tax_system(),
            situation=situation(h, wages, benefit),
        )
        gross = np.zeros(len(wages))
        for name in (
            "jobseeker_support",
            "jobseeker_support_tax",
            "sole_parent_support",
            "sole_parent_support_tax",
        ):
            people = np.array(sim.calculate(name, PERIOD), dtype=float).reshape(
                len(wages), -1
            )
            gross += people[:, : len(h.adult_ages)].sum(axis=1)
        if benefit != "none":
            assert gross[0] > 0
        for wage, point, support in zip(wages, points, gross, strict=True):
            weekly = (wage + h.partner_wages + support) / 52
            rate = min(h.childcare_hourly_fee, RATES[bisect_right(limits, weekly)])
            work = math.ceil(Fraction(wage, 52) / Fraction(str(h.hourly_wage)))
            if len(h.adult_ages) == 2:
                work = min(math.ceil(h.partner_hours), work)
            hours = sum(
                min(math.ceil(paid), max(work, 9), 50) for paid in h.childcare_hours
            )
            assert point[line]["childcare_subsidy"] == round(rate * hours * 52, 2), (
                line,
                wage,
            )
        for n, edge in enumerate(edges):
            i = wages.index(edge)
            assert [
                point[line]["childcare_hourly_rate"] for point in points[i - 1 : i + 2]
            ] == [
                RATES[n],
                RATES[n + 1],
                RATES[n + 1],
            ]


def test_caps_minimum_and_nine_hour_transition():
    h = replace(EXAMPLE, hourly_wage=10, childcare_hours=[80], benefit="none")
    wages = [0, 8 * 520, 9 * 520 - 1, 9 * 520, 10 * 520, 10_660, 60 * 520]
    payments = childcare.annual_payments(h, wages, {"none": [w / 52 for w in wages]})[
        "none"
    ]
    assert [year.annual for year in payments] == pytest.approx(
        [hours * 6.72 * 52 for hours in (9, 9, 9, 9, 10, 21, 50)]
    )
    h = replace(h, childcare_hours=[3], childcare_hourly_fee=2)
    assert childcare.annual_payments(h, [0], {"none": [0]})["none"][0].annual == 312
    with pytest.raises(ValueError):
        replace(h, childcare_hours=[2.999])


@pytest.mark.parametrize("partner,expected", [(0, 9), (14, 14), (32, 20)])
def test_working_hours_of_both_partners(partner, expected):
    h = replace(PARTNERS, partner_hours=partner, partner_wages=partner * 1000)
    pay = 20 * h.hourly_wage * 52
    weekly = (pay + h.partner_wages) / 52
    result = childcare.annual_payments(h, [pay], {"none": [weekly]})
    assert result["none"][0].annual == pytest.approx(expected * 6.72 * 52)


@pytest.mark.parametrize(
    "h,edge,net_fees",
    [
        # $14,040 billed. 10.99 hours of work count as 11. Covered hours rise to 30 by the first rate cut.
        (EXAMPLE, 58812, [10196.16, 3556.80, 5678.40]),
        # $11,700 billed. The partner's 14 hours limit the subsidy on all three points.
        (PARTNERS, 38812, [6807.84, 6807.84, 7797.92]),
    ],
    ids=["sole-parent", "couple"],
)
def test_familyboost_uses_remaining_fees(h, edge, net_fees):
    points = calculate_points(h, [20000, edge - 1, edge])
    for point, fees in zip(points, net_fees, strict=True):
        for key, grant in (("receiving", h.benefit), ("without_benefit", "none")):
            expected = direct(h, point["earned_income"], grant, fees=fees)
            assert (
                point[key]["familyboost_tax_credit"]
                == expected["familyboost_tax_credit"]
                > 0
            )
    assert points[2]["familyboost_tax_credit"] > points[1]["familyboost_tax_credit"]


def test_baby_and_older_child_have_different_weeks_of_subsidy_and_fees():
    h = replace(TWO, child_ages=[0, 2], childcare_hours=[9, 6], childcare_hourly_fee=9)
    (point,) = calculate_points(h, [26000])
    paid_hours = 9 * 26 + 6 * 52
    for row in (point, point["receiving"], point["without_benefit"]):
        assert row["household_costs"] == {"rent": 23400, "childcare": paid_hours * 9}
    for key, grant in (("receiving", h.benefit), ("without_benefit", "none")):
        assert point[key]["childcare_subsidy"] == round(paid_hours * 6.72, 2)
        expected = direct(h, 26000, grant, fees=paid_hours * (9 - 6.72))
        assert (
            point[key]["familyboost_tax_credit"]
            == expected["familyboost_tax_credit"]
            > 0
        )


def test_baby_high_fees_only_in_last_two_quarters():
    h = replace(
        PARTNERS,
        child_ages=[0],
        hourly_wage=35,
        partner_wages=80000,
        partner_hours=40,
        benefit="none",
        childcare_hours=[45],
        childcare_hourly_fee=10,
    )
    (point,) = calculate_points(h, [50000])
    assert point["childcare_subsidy"] == 0
    expected = direct(h, 50000, "none", quarters=(0, 0, 5850, 5850))
    assert point["familyboost_tax_credit"] == expected["familyboost_tax_credit"] == 3120


def test_older_sibling_rate_changes_at_birth_in_one_request(monkeypatch):
    h = replace(EXAMPLE, child_ages=[0, 3], childcare_hours=[0, 30], benefit="none")
    calls = []
    run = childcare.run_cases

    def record(cases, deadline):
        calls.append(len(cases))
        return run(cases, deadline)

    monkeypatch.setattr(childcare, "run_cases", record)
    wages = [58811, 58812, 60000, 67651, 67652]
    points = calculate_points(h, wages)
    assert calls == [2 * len(wages)]
    assert [p["childcare_subsidy"] for p in points] == [
        10483.20,
        9422.40,
        9422.40,
        9422.40,
        8361.60,
    ]
    assert [p["childcare_hourly_rate_before_birth"] for p in points] == [
        6.72,
        5.36,
        5.36,
        5.36,
        5.36,
    ]
    assert [p["childcare_hourly_rate"] for p in points] == [
        6.72,
        6.72,
        6.72,
        6.72,
        5.36,
    ]
    expected = direct(h, 60000, "none", quarters=(1419.60, 1419.60, 889.20, 889.20))
    assert (
        points[2]["familyboost_tax_credit"]
        == expected["familyboost_tax_credit"]
        == 1847.04
    )


def test_small_batches_give_the_same_answer(monkeypatch):
    h = replace(THREE, child_ages=[0, 4, 9])
    wages = [0, 30_000, 60_000, 90_000]
    expected = calculate_points(h, wages)
    calls = []
    run = childcare.run_cases

    def record(cases, deadline):
        calls.append((len(cases), deadline))
        return run(cases, deadline)

    monkeypatch.setattr(childcare, "run_cases", record)
    monkeypatch.setattr(childcare, "BATCH", 5)
    assert calculate_points(h, wages) == expected
    sizes, deadlines = zip(*calls, strict=True)
    assert len(sizes) > 2 and set(sizes[:-1]) == {5}
    # The batches share one time limit.
    assert len(set(deadlines)) == 1


def test_no_batch_starts_after_the_deadline(monkeypatch):
    clock = [100.0]
    left = []

    def slow_engine(*args, timeout, **kwargs):
        left.append(timeout)
        clock[0] += 30
        return b"{}"

    def slow_json(value, **kwargs):
        clock[0] += 10
        return "{}"

    monkeypatch.setattr(childcare.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(childcare.subprocess, "check_output", slow_engine)
    monkeypatch.setattr(childcare.json, "dumps", slow_json)
    case = {"case": childcare.facts(EXAMPLE, 0, 0, 2, 30, 1)}
    deadline = clock[0] + childcare.ENGINE_SECONDS
    childcare.run_cases(case, deadline)
    # Preparing the request counts against the limit too.
    assert left == [35]
    with pytest.raises(childcare.ChildcareTimeout):
        childcare.run_cases(case, deadline)
    assert left == [35]


def test_childcare_hours_follow_input_order():
    readme = (Path(__file__).resolve().parents[1] / "README.md").read_text()
    assert "in the same order as `child_ages`" in readme
    h = replace(TWO, child_ages=[7, 2], childcare_hours=[0, 20.5])
    assert calculate_points(h, [40000])[0]["childcare_subsidy"] == 7338.24


def test_part_hours_round_up_to_a_whole_hour_a_week():
    """Work and Income pays 36 hours for 35 hours 15 minutes, and rounds weekly work hours too:
    https://map.workandincome.govt.nz/map/income-support/extra-help/childcare-assistance-programme/rounding-of-hours-01.html
    The page covers care. For work hours, see page 10 of the guide that childcare.facts cites.
    """
    h = HouseholdInput(
        [36], [2], 25, 0, 1, 0, childcare_hours=[35.25], childcare_hourly_fee=9
    )
    (point,) = calculate_points(h, [52_000])
    assert point["childcare_subsidy"] / 52 == pytest.approx(241.92, abs=1e-9)
    # 20.77 hours of work and 20.5 of care, so 21 of each.
    (point,) = calculate_points(TWO, [27_000])
    assert point["childcare_subsidy"] == 7338.24
    # Exactly 20 hours of work, then a dollar a year more.
    exact, over = calculate_points(replace(TWO, benefit="none"), [26_000, 26_001])
    assert [exact["childcare_subsidy"], over["childcare_subsidy"]] == [6988.80, 7338.24]


def test_couple_rounds_the_shorter_week():
    h = replace(PARTNERS, benefit="none", partner_hours=14.5)
    # Adult 1 works 13.2 hours, then 29.2. The partner works 14.5.
    points = calculate_points(h, [17_160, 38_000])
    assert [p["childcare_subsidy"] for p in points] == [
        round(hours * 6.72 * 52, 2) for hours in (14, 15)
    ]


def test_subsidy_never_passes_the_fees():
    """21 hours at the $5 fee would be $105 a week, but the family pays $102.50."""
    h = replace(TWO, childcare_hourly_fee=5, benefit="none")
    (point,) = calculate_points(h, [40_000])
    assert (
        point["childcare_subsidy"]
        == 102.50 * 52
        == point["household_costs"]["childcare"]
    )
    assert point["familyboost_tax_credit"] == 0
    # The limit is for each child. At 40 hours of work, the other child has 20 hours of fees left to pay.
    two = replace(h, child_ages=[2, 3], childcare_hours=[20.5, 60])
    (point,) = calculate_points(two, [52_000])
    assert point["childcare_subsidy"] == round((102.50 + 40 * 5) * 52, 2)


@pytest.mark.parametrize(
    "fee,capped", [(0.01, True), (5.40, True), (6.72, False), (200, False)]
)
def test_fee_bounds_and_strict_schedule_cap(fee, capped):
    h = replace(EXAMPLE, childcare_hourly_fee=fee, benefit="none")
    before, after = calculate_points(h, [58811, 58812])
    assert before["childcare_hourly_rate"] == min(fee, 6.72)
    assert before["childcare_rate_capped"] is capped
    assert after["childcare_hourly_rate"] == min(fee, 5.36)
    assert after["childcare_rate_capped"] is (fee < 5.36)


@pytest.mark.parametrize("fee", [0, 0.00001, 0.0099, 200.01, 1e16, 2**64, 10**400])
def test_bad_fee_returns_400_before_calculation(fee):
    fields = {**asdict(EXAMPLE), "childcare_hourly_fee": fee}
    body = json.dumps({"household": fields, "max_earned_income": 0}).encode()
    headers = (
        f"POST /api/series HTTP/1.0\r\nContent-Length: {len(body)}\r\n\r\n".encode()
    )
    status, response = http_response(headers + body)
    assert status == 400
    finer_than_a_cent = fee in (0.0099, 0.00001)
    sentence = "two decimal places" if finer_than_a_cent else "$0.01 to $200 an hour"
    assert sentence in response["error"]


def test_engine_decimals_use_fixed_point():
    for value, expected in (
        (1e-7, "0.0000001"),
        (1e16, "10000000000000000"),
        (9.25, "9.25"),
    ):
        assert childcare.scalar(value) == {"kind": "decimal", "value": expected}


@pytest.mark.parametrize(
    "name",
    [
        "earned_income",
        "partner_wages",
        "jobseeker_support_tax",
        "sole_parent_support_tax",
        *BENEFITS,
        "temporary_additional_support",
    ],
)
def test_income_one_component_at_a_time(name, monkeypatch):
    counted = {
        "earned_income",
        "partner_wages",
        "jobseeker_support",
        "sole_parent_support",
        "jobseeker_support_tax",
        "sole_parent_support_tax",
    }

    # Put each payment on the second adult alone, or on the single recipient
    # for a family-level amount. Verify the actual income handed to Axiom.
    class Model:
        def __init__(self, **kwargs):
            pass

        def calculate(self, variable, period):
            value = 52 if variable == name else 0
            if variable in model.FAMILY_LINES or variable == "accommodation_supplement":
                return [value]
            return [0, value, 0]

    monkeypatch.setattr(model, "Simulation", Model)
    pay = 52 if name == "earned_income" else 0
    partner = 52 if name == "partner_wages" else 0
    h = replace(PARTNERS, partner_wages=partner, partner_hours=1 if partner else 0)
    _, incomes = model._simulate(None, h, [pay], "jobseeker_support")
    assert incomes.tolist() == [1 if name in counted else 0]


@pytest.mark.parametrize(
    "changes",
    [
        {"childcare_hours": []},
        {"childcare_hours": [3, 0]},
        {"childcare_hours": None},
        {"childcare_hours": 3},
        {"childcare_hours": "3"},
        {"childcare_hours": [None]},
        {"childcare_hours": [False]},
        {"childcare_hours": ["5"]},
        {"childcare_hours": [-1]},
        {"childcare_hours": [2.99]},
        {"childcare_hours": [80.01]},
        {"childcare_hours": [0]},
        {"child_ages": [5]},
        {"child_ages": [17]},
        {"childcare_hourly_fee": "1"},
        {"childcare_hourly_fee": None},
        {"childcare_hourly_fee": True},
        {"childcare_hourly_fee": -1},
        {"childcare_hourly_fee": 0},
        {"ece_fees": 10},
        *[{"childcare_hours": [x]} for x in (math.inf, -math.inf, math.nan)],
        *[{"childcare_hourly_fee": x} for x in (math.inf, -math.inf, math.nan)],
    ],
)
def test_invalid_childcare_api(changes):
    with pytest.raises(ValueError):
        series({"household": {**asdict(EXAMPLE), **changes}})


def test_defaults_and_omitted_fields():
    fields = asdict(TWO)
    fields.pop("childcare_hours")
    with pytest.raises(ValueError):
        series({"household": fields})
    fields.pop("childcare_hourly_fee")
    assert HouseholdInput(**fields).childcare_hours == [0, 0]
    with pytest.raises(ValueError):
        series({"household": {**fields, "childcare_hours": [3, 0]}})


@pytest.fixture
def one_case(monkeypatch):
    # Keep API failure tests independent of PolicyEngine's running time.
    monkeypatch.setattr(model, "_simulate", lambda *args, **kwargs: ({}, [0]))
    h = replace(EXAMPLE, benefit="none")
    return lambda: series({"household": asdict(h), "max_earned_income": 0})


def test_missing_engine(one_case, monkeypatch):
    monkeypatch.setenv(
        "NZ_AXIOM_ENGINE", str(childcare.ARTIFACT.with_suffix(".absent"))
    )
    with pytest.raises(childcare.EngineUnverified, match="verify"):
        one_case()


@pytest.mark.parametrize(
    "field", ["engine_sha256", "compiled_sha256", "rulespec_commit"]
)
def test_wrong_receipt(one_case, field, monkeypatch):
    receipt = json.loads(childcare.RECEIPT.read_bytes())
    receipt[field] = "invalid"

    class Receipt:
        @staticmethod
        def read_bytes():
            return json.dumps(receipt).encode()

    monkeypatch.setattr(childcare, "RECEIPT", Receipt)
    with pytest.raises(childcare.EngineUnverified, match="verify"):
        one_case()


def test_engine_failure(one_case, monkeypatch):
    def fail(*args, **kwargs):
        raise subprocess.CalledProcessError(1, "run-compiled")

    monkeypatch.setattr(subprocess, "check_output", fail)
    with pytest.raises(childcare.ChildcareError, match="could not calculate"):
        one_case()


@pytest.mark.parametrize("fault", ["missing", "extra", "duplicate", "payment", "mode"])
def test_invalid_engine_response(one_case, fault, monkeypatch):
    run = childcare.run_cases

    def damage(cases, seconds):
        response = run(cases, seconds)
        rows = response["results"]
        if fault == "missing":
            rows.clear()
        elif fault == "extra":
            rows.append(dict(rows[0], entity_id="other"))
        elif fault == "duplicate":
            rows.append(rows[0])
        elif fault == "payment":
            del rows[0]["outputs"][childcare.PAYMENT]
        else:
            response["metadata"]["actual_mode"] = "unknown"
        return response

    monkeypatch.setattr(childcare, "run_cases", damage)
    with pytest.raises(childcare.ChildcareError, match="Invalid or incomplete"):
        one_case()
