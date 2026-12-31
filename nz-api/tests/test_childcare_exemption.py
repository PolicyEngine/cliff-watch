"""The $20 childcare exemption, against the Act's own arithmetic rather than the model's.

Social Security Act 2018, Schedule 4 Part 1 clauses 1(f) and 5, Part 2 clauses 1 and 2, and
Income Test 1 in Schedule 2: $521.52 a week, less 30 cents for each dollar of weekly income from
$160 to $250 and 70 cents for each dollar over $250. Jobseeker Support drops the cents of each week's
income. Sole Parent Support drops them once, from the income for its 52 weeks (Social Security
Regulations 2018, reg 205 and Schedule 6). MSD gives its limits by the year:
https://map.workandincome.govt.nz/map/income-support/main-benefits/sole-parent-support/charging-income-01.html
"""

import math
from dataclasses import replace
from fractions import Fraction
from types import SimpleNamespace

import numpy as np
import pytest

from nz_cliff_watch import model
from nz_cliff_watch.calculator import HouseholdInput, calculate_points
from tests.families import EXAMPLE, PARTNERS, THREE, TWO

HOURS = [x / 2 for x in range(81)]


WEEKS = {"jobseeker_support": 1, "sole_parent_support": 52}


def benefit_by_hand(benefit, pay, exempt):
    period = WEEKS[benefit]
    income = math.floor(round((pay - exempt) * period, 3)) / period
    return max(
        0, 521.52 - 0.3 * min(max(income - 160, 0), 90) - 0.7 * max(income - 250, 0)
    )


def weeks(h, hours=HOURS):
    pays = [round(x * h.hourly_wage * 52) for x in hours]
    for pay, point in zip(pays, calculate_points(h, pays), strict=True):
        yield (
            pay / 52,
            {
                k: v / 52
                for k, v in point["receiving"].items()
                if isinstance(v, float | int)
            },
        )


@pytest.mark.parametrize(
    "h",
    [
        EXAMPLE,
        TWO,
        THREE,
        replace(EXAMPLE, childcare_hourly_fee=5.4),
        replace(EXAMPLE, childcare_hours=[10]),
        replace(EXAMPLE, childcare_hours=[3], childcare_hourly_fee=7),
    ],
)
@pytest.mark.parametrize("benefit", ["sole_parent_support", "jobseeker_support"])
def test_sole_parent_benefit(h, benefit):
    seen = set()
    for pay, week in weeks(replace(h, benefit=benefit)):
        uncovered = (
            sum(h.childcare_hours) * h.childcare_hourly_fee - week["childcare_subsidy"]
        )
        exempt = max(0, min(20, uncovered, pay))
        seen.add(round(exempt, 2))
        expected = benefit_by_hand(benefit, pay, exempt)
        if benefit == "jobseeker_support" and pay / h.hourly_wage >= 30:
            expected = 0  # It's not for people in full-time employment.
        assert week[benefit] == pytest.approx(expected, abs=0.02)
    assert 0 in seen and len(seen) > 1


def test_work_and_income_example():
    """At $525 a week with more than $20 of childcare left to pay: 521.52 - 27 - 0.7 x 255."""
    ((_, week),) = weeks(EXAMPLE, [15])
    assert week["sole_parent_support"] == pytest.approx(316.02, abs=0.01)
    assert week["net_resources"] == pytest.approx(1381.68, abs=0.01)


def test_full_exemption_when_the_subsidy_pays_nothing():
    """No household here reaches this: care starts at three hours, and the subsidy covers some of it."""
    half = SimpleNamespace(payment=0)
    year = SimpleNamespace(first_half=half, second_half=half)
    assert model.childcare_exemption(EXAMPLE, [27_300], [year]) == ([20], [20])


def test_no_childcare_no_exemption():
    for pay, week in weeks(
        replace(EXAMPLE, childcare_hours=[0], childcare_hourly_fee=0)
    ):
        assert week["sole_parent_support"] == pytest.approx(
            benefit_by_hand("sole_parent_support", pay, 0), abs=0.02
        )


def test_couples_get_no_exemption(monkeypatch):
    """Clause 5 covers clauses 1(e) and 1(f) only, which are for single people."""
    monkeypatch.setattr(model, "childcare_exemption", lambda *_: pytest.fail("couple"))
    assert calculate_points(PARTNERS, [0, 20_000, 40_000])


def test_exemption_never_changes_the_subsidy(monkeypatch):
    """So the exemption can be worked out once, from the subsidy the household has without it."""
    seen = []
    keep = model.annual_payments

    def spy(h, wages, incomes):
        seen.append((h, wages))
        return keep(h, wages, incomes)

    monkeypatch.setattr(model, "annual_payments", spy)
    for h in (EXAMPLE, TWO, THREE):
        for benefit in ("sole_parent_support", "jobseeker_support"):
            h = replace(h, benefit=benefit)
            wages = [x * 250 for x in range(220)]
            rows = calculate_points(h, wages)
            incomes = [
                (pay + gross(row["receiving"][benefit])) / 52
                for pay, row in zip(wages, rows, strict=True)
            ]
            years = keep(h, wages, {benefit: incomes})[benefit]
            assert [
                row["receiving"]["childcare_subsidy"] for row in rows
            ] == pytest.approx([year.annual for year in years], abs=0.006)
    assert len(seen) == 6


def gross(net):
    """The benefit before tax: 10.5% to $15,600 a year, then 17.5%."""
    return net / 0.895 if net <= 15_600 * 0.895 else 15_600 + (net - 13_962) / 0.825


# A sole parent with a baby in care from October and a 7-year-old who isn't in care, so only the
# second half of the year has childcare costs.
BABY_IN_CARE = HouseholdInput(
    [30],
    [0, 7],
    35,
    600,
    1,
    0,
    "sole_parent_support",
    childcare_hours=[30, 0],
    childcare_hourly_fee=9,
)
# Either side of $160, $250 and the end of the benefit in each half, with and without the $20
EDGES = [150, 160, 165, 170, 180, 185, 249, 251, 265, 270, 275, 525, 940, 954, 956]


@pytest.mark.parametrize("benefit", ["sole_parent_support", "jobseeker_support"])
def test_each_half_has_its_own_income_test(benefit):
    h = replace(BABY_IN_CARE, benefit=benefit)
    for pay, week in weeks(h, [edge / h.hourly_wage for edge in EDGES]):
        first, second = (benefit_by_hand(benefit, pay, exempt) for exempt in (0, 20))
        assert first > 0
        assert week[benefit] == pytest.approx((first + second) / 2, abs=0.02), pay


@pytest.mark.parametrize("benefit", ["sole_parent_support", "jobseeker_support"])
def test_whole_dollars_are_exact(benefit):
    """At $32,035, October to March counts $597.999992 a week. For Jobseeker Support that's $597, and
    in 32 bits it's $598. For Sole Parent Support it's $31,095.9996 a year, so $31,095.
    """
    h = replace(
        BABY_IN_CARE,
        hourly_wage=33.33,
        benefit=benefit,
        childcare_hours=[22.59, 0],
        childcare_hourly_fee=5.03,
    )

    period = WEEKS[benefit]

    def paid(income):  # Income is above $250 a week here.
        assert income > 250
        counted = Fraction(math.floor(income * period), period)
        return Fraction("521.52") - 27 - Fraction("0.7") * (counted - 250)

    pays = range(32_000, 32_400)
    for pay, point in zip(pays, calculate_points(h, list(pays)), strict=True):
        # The $5.03 fee is below the full subsidy, which covers the 19 whole hours the parent works.
        week = Fraction(pay, 52)
        assert 18 < week / Fraction("33.33") < 19
        uncovered = Fraction("5.03") * (Fraction("22.59") - 19)
        year = 26 * (paid(week) + paid(week - uncovered))
        assert point["receiving"][benefit] == pytest.approx(float(year), abs=0.011), pay


def test_a_benefit_counts_as_paid_from_a_cent_a_year():
    paid = model.is_paid(np.array([0, 0.0022, 0.0049, 0.005, 0.01, 52]))
    assert paid.tolist() == [False, False, False, True, True, True]


def test_whole_dollars():
    assert model.whole_dollars(Fraction("609.99998269")) == 609
    # The subsidy can carry a rounding error of about 0.00000000000001.
    assert model.whole_dollars(610 - Fraction(1, 10**13)) == 610
    assert model.whole_dollars(49_736 - 52 * Fraction(1, 10**12)) == 49_736
    # The closest that accepted inputs can come to a whole dollar: see whole_dollars.
    assert model.whole_dollars(610 - Fraction(1, 52 * 10_000)) == 609


def test_benefit_that_crosses_the_first_threshold_in_one_half():
    """$170 a week: $518.52 for 26 weeks, then $521.52. Averaging the $20 first would give $521.52 all year."""
    (point,) = calculate_points(BABY_IN_CARE, [8_840])
    assert point["on_benefit"]
    assert point["sole_parent_support"] == pytest.approx(27_041.04, abs=0.01)


def test_nobody_claims_a_benefit_that_ends_for_half_the_year():
    """From $49,736 to $50,775 a year, only October to March pays any benefit: $14 a week at most.

    Claiming it would cost the In-Work Tax Credit for those 26 weeks, which is worth more than
    that $14 and the larger Accommodation Supplement together.
    """
    for pay in (49_736, 49_770, 50_440, 50_775):
        first, second = (
            benefit_by_hand("sole_parent_support", pay / 52, exempt)
            for exempt in (0, 20)
        )
        assert first == 0 < second <= 14
        (point,) = calculate_points(BABY_IN_CARE, [pay])
        off = point["without_benefit"]
        assert point["receiving"] == off
        assert off["sole_parent_support"] == 0 and not point["on_benefit"]
        # On a benefit, the supplement ignores pay. Off it, 25c goes for each dollar over $906.
        supplement = math.ceil(0.25 * (pay / 52 - 906))
        assert off["in_work_tax_credit"] / 2 > 26 * (14 + supplement)


def test_a_supplied_benefit_changes_nothing_else():
    """Setting the benefit's amount gives the lines that the model gets when it works out the same amount."""
    system, wages = model.tax_system(), [0, 8_840, 20_000, 45_000]
    for benefit in ("sole_parent_support", "jobseeker_support"):
        for h in (
            replace(BABY_IN_CARE, benefit=benefit),
            replace(TWO, benefit=benefit),
        ):
            lines, income = model._simulate(system, h, wages, benefit)
            again, same = model._simulate(
                system, h, wages, benefit, grant=lines[benefit]
            )
            assert {k: v.tolist() for k, v in again.items()} == {
                k: v.tolist() for k, v in lines.items()
            }
            assert same.tolist() == income.tolist()


def test_receiving_line_ends_with_the_benefit():
    """No winter payment or on-benefit supplement outlasts the benefit, with or without a baby."""
    for h in (EXAMPLE, TWO, BABY_IN_CARE):
        for point in calculate_points(h, [30_000, 60_000]):
            on = point["receiving"]
            if point["earned_income"] == 30_000:
                assert on["sole_parent_support"] > 0 and on["winter_energy_payment"] > 0
            else:
                assert on == point["without_benefit"]
                assert on["winter_energy_payment"] == 0
