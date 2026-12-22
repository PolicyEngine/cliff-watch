import itertools
import json
import math
import random
from dataclasses import asdict, replace
from fractions import Fraction

import pytest
from policyengine_core.simulations import Simulation

from api._shared import series
from nz_cliff_watch.calculator import (
    HouseholdInput,
    calculate_income_series,
    calculate_points,
    cents,
)
from nz_cliff_watch.config import BENEFITS, DEDUCTIONS
from nz_cliff_watch.model import family_work_hours, tax_system
from tests.families import COUPLE, EXAMPLE, FAMILIES, PARTNERS, SINGLE, SOLE, TWO


def direct(h, wage, benefit, fees=0, quarters=None):
    """Independent, single-family situation and extraction, including both adults."""
    people = {
        "parent": {
            "age": h.adult_ages[0],
            "employment_income": wage,
            "work_hours_per_week": wage / 52 / h.hourly_wage,
            "accommodation_supplement_area": h.area,
            "accommodation_supplement_weekly_costs": h.weekly_rent,
            "accommodation_supplement_cash_assets": h.cash_assets,
            "familyboost_annual_ece_fees": fees,
        },
    }
    if quarters is not None:
        q1, q2, q3, q4 = quarters
        people["parent"].update(
            familyboost_ece_fees_q1=q1,
            familyboost_ece_fees_q2=q2,
            familyboost_ece_fees_q3=q3,
            familyboost_ece_fees_q4=q4,
        )
    if benefit == "jobseeker_support":
        people["parent"].update(receiving_jobseeker_support=True)
    if benefit == "sole_parent_support":
        people["parent"].update(
            receiving_sole_parent_support=True,
            is_sole_parent=True,
            in_work_tax_credit_excluded_payment=True,
            mftc_excluded_payment=True,
            winter_energy_payment_receiving_other_qualifying_benefit=True,
            accommodation_supplement_beneficiary_status="BENEFICIARY",
        )
    if len(h.adult_ages) == 2:
        people["parent"]["has_partner"] = True
        people["partner"] = {
            "age": h.adult_ages[1],
            "has_partner": True,
            "employment_income": h.partner_wages,
            "work_hours_per_week": h.partner_hours,
            "familyboost_partner_is_claimant": True,
        }
    parents = list(people)
    children = [f"child{i}" for i in range(len(h.child_ages))]
    for child, age in zip(children, h.child_ages):
        people[child] = {"age": age}
    sim = Simulation(
        tax_benefit_system=tax_system(),
        situation={
            "people": {
                name: {k: {"2027": v} for k, v in inputs.items()}
                for name, inputs in people.items()
            },
            "benefit_units": {
                "unit": {
                    "adults": parents,
                    "children": children,
                    "jobseeker_weekly_assessable_income": {
                        "2027": (wage + h.partner_wages) / 52
                    },
                }
            },
            "families": {"family": {"parents": parents, "children": children}},
            "households": {"home": {"members": list(people)}},
        },
    )

    def total(name):
        return sum(map(float, sim.calculate(name, "2027")))

    amounts = {
        k: round(total(k), 2)
        for k in (
            "jobseeker_support",
            "sole_parent_support",
            "winter_energy_payment",
            "accommodation_supplement",
            "family_tax_credit",
            "in_work_tax_credit",
            "minimum_family_tax_credit",
            "best_start",
            "familyboost_tax_credit",
        )
    }
    tax = round(
        total("income_tax_after_credits")
        - total("jobseeker_support_tax")
        - total("sole_parent_support_tax"),
        2,
    )
    levy = round(total("acc_earners_levy"), 2)
    net = round(wage + h.partner_wages + sum(amounts.values()) - tax - levy, 2)
    return dict(
        **amounts,
        childcare_subsidy=0,
        earned_income=wage,
        partner_wages=h.partner_wages,
        income_tax=tax,
        acc_earners_levy=levy,
        net_resources=net,
        household_costs={"rent": round(52 * h.weekly_rent, 2), "childcare": 0},
    )


@pytest.mark.parametrize("h", FAMILIES)
def test_every_line_matches_independent_simulations(h):
    points = calculate_income_series(h, step=10_000)["data"]
    assert len(points) == 13
    for point in points:
        wage = point["earned_income"]
        on = direct(h, wage, h.benefit)
        off = direct(h, wage, "none") if h.benefit != "none" else on
        if not on.get(h.benefit):  # Nothing that depends on the benefit outlasts it.
            on = off
        active = (
            on.get(h.benefit, 0) > 0 and on["net_resources"] >= off["net_resources"]
        )
        assert point["on_benefit"] is active
        assert point["receiving"] == on
        assert point["without_benefit"] == off
        chosen = on if active else off
        assert {k: point[k] for k in chosen} == chosen


def test_couple_wages_shares_and_single_claims():
    h = replace(
        COUPLE, benefit="jobseeker_support", partner_wages=10500, partner_hours=12
    )
    points = calculate_income_series(h, max_earned_income=60000, step=30000)["data"]
    for point in points:
        expected = direct(h, point["earned_income"], h.benefit)
        if not expected["jobseeker_support"]:
            expected = direct(h, point["earned_income"], "none")
        assert point["receiving"] == expected
    assert (
        points[0]["receiving"]["jobseeker_support"]
        > points[1]["receiving"]["jobseeker_support"]
        > 0
    )
    assert points[2]["jobseeker_support"] == 0
    assert points[0]["winter_energy_payment"] == 700


def test_seeded_households():
    rng = random.Random(1215)
    for i in range(12):
        couple = i % 2 == 1
        children = [rng.randrange(18) for _ in range(rng.randrange(4))]
        benefit = rng.choice(["none", "jobseeker_support"])
        if not couple and children and i % 4 == 0:
            benefit = "sole_parent_support"
        if benefit == "sole_parent_support" and min(children) >= 14:
            benefit = "jobseeker_support"
        older = [age for age in children if age]
        if 0 in children and (not older or (not couple and min(older) >= 14)):
            benefit = "none"
        h = HouseholdInput(
            adult_ages=[rng.randrange(25, 60) for _ in range(1 + couple)],
            child_ages=children,
            hourly_wage=rng.randrange(2000, 5500) / 100,
            weekly_rent=rng.randrange(850),
            area=rng.randint(1, 4),
            cash_assets=rng.randrange(12000),
            benefit=benefit,
            partner_wages=rng.randrange(80000) if couple else 0,
            partner_hours=rng.randrange(1, 41) if couple else 0,
            childcare_hours=[10 if age < 5 else 0 for age in children],
            childcare_hourly_fee=8 if any(age < 5 for age in children) else 0,
        )
        for point in calculate_income_series(h, step=2500)["data"]:
            for row in (point, point["receiving"], point["without_benefit"]):
                amounts = [row[k] for k in BENEFITS]
                amounts.extend(-row[k] for k in DEDUCTIONS)
                amounts.extend((row["earned_income"], row["partner_wages"]))
                assert all(map(math.isfinite, amounts))
                assert round(sum(amounts), 2) == row["net_resources"]
                if row["jobseeker_support"] or row["sole_parent_support"]:
                    assert (
                        row["in_work_tax_credit"]
                        == row["minimum_family_tax_credit"]
                        == 0
                    )


def test_minimum_family_tax_credit_starts_at_exactly_30_hours():
    """10.2 and 19.8 hours are 30, but add up to 29.9999990 in 32 bits."""
    h = replace(
        PARTNERS,
        adult_ages=[35, 33],
        child_ages=[2, 7],
        hourly_wage=25,
        weekly_rent=450,
        cash_assets=2000,
        benefit="none",
        partner_wages=25_740,
        childcare_hours=[0, 0],
        childcare_hourly_fee=0,
    )
    credits = [
        calculate_points(replace(h, partner_hours=hours), [13_260])[0][
            "minimum_family_tax_credit"
        ]
        for hours in (19.79, 19.8, 19.81)
    ]
    assert credits == [0, 2408.80, 2408.80]


def test_work_hours_stay_on_the_right_side_of_the_minimum():
    rng = random.Random(1222)
    at_minimum = 0
    for _ in range(20_000):
        cents = rng.randrange(1, 100_001)
        family, hours = rng.choice([(SINGLE, 0), (PARTNERS, rng.randrange(1, 3000))])
        # Pay for exactly 20 or 30 hours together, or a dollar either side
        gap = Fraction(rng.choice([2000, 3000]) - hours, 100)
        pay = math.floor(gap * 52 * cents / 100) + rng.randrange(-1, 3)
        if pay < 0:
            continue
        h = replace(family, hourly_wage=cents / 100, partner_hours=hours / 100)
        total = Fraction(100 * pay, 52 * cents) + Fraction(hours, 100)
        stored = family_work_hours(h, pay)
        at_minimum += total in (20, 30)
        for minimum in (20, 30):
            assert (stored >= minimum) == (total >= minimum), (h, pay)
    assert at_minimum > 100


@pytest.mark.parametrize(
    "field,good,bad,message",
    [
        ("partner_wages", [23_999, 24_000.0], [23_999.9991, 0.5], "whole dollars"),
        ("cash_assets", [8100], [8100.01], "whole dollars"),
        ("weekly_rent", [450.01, 0.1], [450.001], "two decimal places"),
        ("hourly_wage", [23.37, 1000], [23.371, 0.011], "two decimal places"),
        ("partner_hours", [19.8, 0.01], [19.80001], "two decimal places"),
        ("childcare_hours", [[10.25], [20.1]], [[10.000000001]], "two decimal places"),
        ("childcare_hourly_fee", [6.82], [6.825], "two decimal places"),
        ("hourly_wage", [], [1000.01], "1,000"),
        ("partner_wages", [1_000_000], [1_000_001], "1,000,000"),
        ("cash_assets", [10**9], [10**9 + 1, 9007199254740992.0], "1,000,000,000"),
    ],
)
def test_input_precision(field, good, bad, message):
    for value in good:
        replace(PARTNERS, **{field: value})
    for value in bad:
        with pytest.raises(ValueError, match=message):
            replace(PARTNERS, **{field: value})


def nearest_cent(amount):
    """An exact fraction in cents, half a cent up."""
    return math.floor(amount * 100 + Fraction(1, 2)) / 100


def test_cents_round_half_up():
    for amount, expected in ((0.005, 0.01), (1.005, 1.01), (8241.585, 8241.59)):
        assert cents(amount) == expected
    assert cents(545.50496) == 545.5
    assert cents(0.0049999) == 0


def test_tax_and_benefit_are_right_to_the_cent():
    """32-bit storage gets some of these a cent or more wrong."""
    rng = random.Random(1222)
    brackets = (
        (0, 15_600, "0.105"),
        (15_600, 53_500, "0.175"),
        (53_500, 78_100, "0.3"),
        (78_100, 180_000, "0.33"),
        (180_000, 10**9, "0.39"),
    )
    # Below $24,000, before any earner tax credit, many come to exactly half a cent.
    wages = [13_001, 999_999, *(rng.randrange(24_000) for _ in range(300))]
    wages += [rng.randrange(70_001, 1_000_001) for _ in range(300)]
    adult = replace(SINGLE, benefit="none")
    for pay, point in zip(wages, calculate_points(adult, wages), strict=True):
        tax = sum(
            max(0, min(pay, high) - low) * Fraction(rate)
            for low, high, rate in brackets
        )
        assert point["income_tax"] == nearest_cent(tax), pay
    wages = [rng.randrange(0, 49_000) for _ in range(300)]
    parent = replace(TWO, childcare_hours=[0, 0], childcare_hourly_fee=0)
    for pay, point in zip(wages, calculate_points(parent, wages), strict=True):
        week = Fraction(pay, 52)
        cut = Fraction("0.3") * min(max(week - 160, 0), 90)
        cut += Fraction("0.7") * max(week - 250, 0)
        support = nearest_cent(52 * (Fraction("521.52") - cut))
        assert point["receiving"]["sole_parent_support"] == support, pay


def test_a_cent_does_not_change_the_better_line():
    """The two lines tie at $64,721.58, and a tie keeps the benefit. In 32 bits it lost a cent."""
    h = replace(
        EXAMPLE, hourly_wage=45, childcare_hours=[3.18], childcare_hourly_fee=6.78
    )
    (point,) = calculate_points(h, [37_972])
    assert point["sole_parent_support"] == 8241.59
    assert point["net_resources"] == point["without_benefit"]["net_resources"]
    assert point["on_benefit"]


def test_familyboost_is_right_to_the_cent():
    h = replace(
        EXAMPLE, benefit="none", childcare_hours=[18.34], childcare_hourly_fee=8.15
    )
    (point,) = calculate_points(h, [45_000])
    assert point["childcare_hourly_rate"] == 6.72
    # 52 weeks x 18.34 hours x $1.43 left to pay x 40% = $545.50496
    assert point["familyboost_tax_credit"] == 545.50


def test_family_tax_credit_is_within_a_step():
    """It's within a cent, unless family income is within 2 cents of a whole dollar."""
    rng = random.Random(1222)
    family = replace(TWO, childcare_hours=[0, 0], childcare_hourly_fee=0)
    full = 7_921 + 6_454

    wages = [44_903, *(rng.randrange(44_900, 95_000) for _ in range(200))]
    alone = replace(family, benefit="none")
    for pay, point in zip(wages, calculate_points(alone, wages), strict=True):
        credit = full - Fraction("0.275") * (pay - 44_900)
        assert abs(point["family_tax_credit"] - credit) < 0.0101, pay

    wages = [rng.randrange(35_000, 49_000) for _ in range(200)]
    for pay, point in zip(wages, calculate_points(family, wages), strict=True):
        support = 52 * (Fraction("521.52") - 27) - Fraction("0.7") * (pay - 52 * 250)
        assert 0 < support < 13_962  # so all the tax on it is at 10.5%
        income = pay + support * Fraction(1000, 895)
        credit = full - Fraction("0.275") * max(0, math.floor(income - 44_900))
        close = abs(income - round(income)) < 0.02
        gap = abs(point["receiving"]["family_tax_credit"] - credit)
        assert gap < (0.2851 if close else 0.0101), pay


def test_benefit_under_a_cent_counts_as_ended():
    """At $49,740 this parent's Sole Parent Support is $0.003 a year. At $49,739 it's $0.70."""
    h = replace(
        SINGLE,
        adult_ages=[30],
        child_ages=[2],
        hourly_wage=35,
        weekly_rent=600,
        area=1,
        cash_assets=0,
        benefit="sole_parent_support",
        childcare_hours=[8.14],
        childcare_hourly_fee=6.73,
    )
    paid, ended = calculate_points(h, [49_739, 49_740])
    assert paid["receiving"]["sole_parent_support"] == pytest.approx(0.70, abs=0.01)
    assert paid["receiving"]["in_work_tax_credit"] == 0
    assert ended["receiving"] == ended["without_benefit"]
    assert ended["receiving"]["in_work_tax_credit"] > 0


def test_no_benefit_matches_both_paths_and_switch_is_whole_row():
    h = replace(SOLE, benefit="none")
    for point in calculate_income_series(h, step=5000)["data"]:
        assert point["receiving"] == point["without_benefit"]
        assert point["net_resources"] == point["without_benefit"]["net_resources"]
    on, off = calculate_income_series(
        SOLE, min_earned_income=25500, max_earned_income=26000
    )["data"]
    assert on["on_benefit"] and not off["on_benefit"]
    assert off["receiving"]["sole_parent_support"] > 0
    assert off["receiving"]["net_resources"] == 67022.04
    assert off["net_resources"] == off["without_benefit"]["net_resources"] == 72531.00
    assert on["sole_parent_support"] > 0 and on["in_work_tax_credit"] == 0
    assert off["sole_parent_support"] == 0 and off["in_work_tax_credit"] > 0
    assert off["winter_energy_payment"] == 0 < off["receiving"]["winter_energy_payment"]
    assert off["net_resources"] > on["net_resources"]


def test_api_losses_reconcile_without_rates():
    payload = {
        "household": asdict(COUPLE),
        "min_earned_income": 38000,
        "max_earned_income": 95000,
    }
    wire = json.dumps(series(payload), allow_nan=False)
    assert "rate" not in wire
    points = json.loads(wire)["data"]
    for key in (
        "is_cliff",
        "cliff_drop_annual",
        "cliff_drivers",
        "net_change_annual",
        "step_annual",
    ):
        assert all(key not in point for point in points)
    losses = [
        (a, b)
        for a, b in itertools.pairwise(points)
        if a["net_resources"] > b["net_resources"]
    ]
    assert losses
    for a, b in losses:
        change = b["earned_income"] - a["earned_income"]
        change += sum(b[k] - a[k] for k in BENEFITS)
        change -= sum(b[k] - a[k] for k in DEDUCTIONS)
        assert round(change, 2) == round(b["net_resources"] - a["net_resources"], 2)


@pytest.mark.parametrize(
    "changes",
    [
        {"partners": False},
        {"adult_ages": []},
        {"area": 5},
        {"benefit": "sole_parent_support"},
        {"hourly_wage": 0},
        {"child_ages": [-1]},
        {"cash_assets": None},
        {"partner_wages": 1},
        {"weekly_rent": math.nan},
        {"benefit": "other"},
    ],
)
def test_unsupported_inputs(changes):
    with pytest.raises(ValueError):
        replace(COUPLE, **changes)


@pytest.mark.parametrize("ages", [[65], [30, 65], [65, 30]])
def test_nobody_aged_65_or_over(ages):
    h = replace(SINGLE, adult_ages=[64], benefit="none")
    with pytest.raises(ValueError, match="NZ Super"):
        replace(h, adult_ages=ages)


def test_sole_parent_support_needs_a_child_under_14():
    replace(SOLE, child_ages=[13, 17])
    with pytest.raises(ValueError, match="turns 14"):
        replace(SOLE, child_ages=[14, 17])
    replace(SOLE, child_ages=[14, 17], benefit="jobseeker_support")


@pytest.mark.parametrize(
    "h,benefit",
    [
        (SOLE, "sole_parent_support"),
        (SOLE, "jobseeker_support"),
        (COUPLE, "jobseeker_support"),
    ],
)
def test_no_main_benefit_when_every_child_is_a_baby(h, benefit):
    for babies in ([0], [0, 0]):
        family = replace(
            h, child_ages=babies, childcare_hours=[0] * len(babies), benefit="none"
        )
        with pytest.raises(ValueError, match="when the baby is born"):
            replace(family, benefit=benefit)
    replace(h, child_ages=[0, 1], benefit=benefit)


def test_point_limit_counts_children_in_paid_care(monkeypatch):
    from nz_cliff_watch import calculator

    monkeypatch.setattr(calculator, "calculate_points", lambda h, wages: wages)
    top = calculator.CHART_MAX_EARNINGS
    six = replace(PARTNERS, child_ages=[3] * 6, childcare_hours=[10] * 6)
    one = replace(six, childcare_hours=[10, 0, 0, 0, 0, 0])
    assert len(calculate_income_series(one, max_earned_income=top)["data"]) == 2001
    with pytest.raises(ValueError, match="416 points"):
        calculate_income_series(six, max_earned_income=top)
    # The page's wider step still fits the largest family.
    wide = calculate_income_series(six, max_earned_income=top, step=2500)["data"]
    assert len(wide) == 401
    assert len(calculate_income_series(six)["data"]) == 241


def test_refuse_incompatible_grant_instead_of_silently_switching():
    for age in (18, 19):
        with pytest.raises(ValueError, match="aged 20 or over"):
            replace(SOLE, adult_ages=[age])
    # At $1 of pay, there's no $0 point to show that the benefit was never paid.
    (point,) = calculate_income_series(
        replace(SOLE, adult_ages=[20]), min_earned_income=1, max_earned_income=1
    )["data"]
    assert point["sole_parent_support"] > 0


def test_jobseeker_jump_and_accommodation_drop_at_refined_wages():
    points = series(
        {
            "household": asdict(SINGLE),
            "min_earned_income": 36000,
            "max_earned_income": 36500,
            "step": 50,
        }
    )["data"]
    before, after = points[:2]
    assert not before["on_benefit"] and not after["on_benefit"]
    assert (
        before["net_resources"] == before["without_benefit"]["net_resources"] == 34582
    )
    # The original grant expires between these points, after the switch.
    grant = before["receiving"]
    assert grant["jobseeker_support"] == 7.8
    assert grant["winter_energy_payment"] > 0 == after["winter_energy_payment"]
    assert after["income_tax"] < grant["income_tax"]
    assert round(after["net_resources"] - grant["net_resources"], 2) == 103.18
    drop = points[-1]
    assert all("rate" not in key for key in drop)
    assert round(points[-2]["net_resources"] - drop["net_resources"], 2) == 11.62
    assert (
        points[-2]["accommodation_supplement"] - drop["accommodation_supplement"] == 52
    )


def test_point_bound_includes_the_final_partial_step(monkeypatch):
    from nz_cliff_watch import calculator

    monkeypatch.setattr(calculator, "calculate_points", lambda h, wages: wages)
    wages = calculate_income_series(SINGLE, max_earned_income=3999, step=2)["data"]
    assert len(wages) == 2001
    assert wages[-2:] == [3998, 3999]
    with pytest.raises(ValueError, match="2,001 points"):
        calculate_income_series(SINGLE, max_earned_income=4001, step=2)


def test_tie_keeps_the_paid_benefit(monkeypatch):
    from nz_cliff_watch import model

    # Both rows net $100. The receiving row pays a grant and the same amount of tax.
    def tied(h, wages):
        return {
            "none": model.Scenario({"jobseeker_support": [0], "income_tax": [0]}, None),
            h.benefit: model.Scenario(
                {"jobseeker_support": [10], "income_tax": [10]}, None
            ),
        }

    monkeypatch.setattr(model, "calculate_benefits", tied)
    (point,) = calculate_income_series(
        SINGLE, min_earned_income=100, max_earned_income=100
    )["data"]
    assert point["on_benefit"] is True
    assert point["jobseeker_support"] == point["income_tax"] == 10
    assert point["net_resources"] == point["without_benefit"]["net_resources"] == 100
