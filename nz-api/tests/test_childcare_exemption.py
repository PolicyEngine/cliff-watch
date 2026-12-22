"""The $20 childcare exemption, against the Act's own arithmetic rather than the model's.

Social Security Act 2018, Schedule 4 Part 1 clauses 1(f) and 5, Part 2 clauses 1 and 2, and
Income Test 1 in Schedule 2: $521.52 a week, less 30 cents for each dollar of weekly income from
$160 to $250 and 70 cents for each dollar over $250. Jobseeker Support counts
whole dollars of income a week. Sole Parent Support can be assessed by the week or the year; the
calculator uses the year, so a part dollar a week counts:
https://map.workandincome.govt.nz/map/income-support/main-benefits/sole-parent-support/charging-income-01.html
"""

import math
from dataclasses import replace
from types import SimpleNamespace

import pytest

from nz_cliff_watch import model
from nz_cliff_watch.calculator import HouseholdInput, calculate_points
from tests.families import EXAMPLE, PARTNERS, THREE, TWO

HOURS = [x / 2 for x in range(81)]


def benefit_by_hand(pay, exempt, benefit="sole_parent_support"):
    income = pay - exempt
    if benefit == "jobseeker_support":
        income = math.floor(income)
    return max(
        0, 521.52 - 0.3 * min(max(income - 160, 0), 90) - 0.7 * max(income - 250, 0)
    )


def weeks(h, hours=HOURS):
    pays = [x * h.hourly_wage for x in hours]
    for pay, point in zip(
        pays, calculate_points(h, [x * 52 for x in pays]), strict=True
    ):
        yield (
            pay,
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
        assert week[benefit] == pytest.approx(
            benefit_by_hand(pay, exempt, benefit), abs=0.02
        )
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
    assert model.childcare_exemption(EXAMPLE, [27_300], [year]).tolist() == [[20], [20]]


def test_no_childcare_no_exemption():
    for pay, week in weeks(
        replace(EXAMPLE, childcare_hours=[0], childcare_hourly_fee=0)
    ):
        assert week["sole_parent_support"] == pytest.approx(
            benefit_by_hand(pay, 0), abs=0.02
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


def test_baby_starts_care_half_way_through_the_year():
    h = HouseholdInput(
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
    ((pay, week),) = weeks(h, [15])
    assert week["sole_parent_support"] == pytest.approx(
        (benefit_by_hand(pay, 0) + benefit_by_hand(pay, 20)) / 2, abs=0.02
    )
