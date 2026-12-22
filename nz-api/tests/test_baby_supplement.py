"""The Accommodation Supplement counts a baby from birth on 1 October, by MSD's rates rather than the model's.

Rates at 1 April 2026, for private renters off a main benefit in area 1:
https://map.workandincome.govt.nz/map/deskfile/extra-help-information/accommodation-supplement-tables/non-beneficiaries-current-01.html
70% of rent over a quarter of the benefit rate, up to the area's limit for the family's size, less 25 cents for
each whole dollar of weekly income over the family's limit, rounded up to a dollar.
"""

import math
from dataclasses import replace

import pytest

from nz_cliff_watch import model
from nz_cliff_watch.calculator import HouseholdInput, calculate_points
from tests.families import BABY, SIBLING

CASES = {"baby": BABY, "sibling": SIBLING}
# A quarter of the benefit rate, the most a week in area 1, the weekly income limit
SOLE_1 = (168.46, 235, 906)
SOLE_2 = (168.46, 305, 906)
COUPLE_0 = (158.49, 235, 1066)
COUPLE_1 = (205.43, 305, 1117)
PAYS = [0, 20_000, 45_000, 50_000, 60_000, 75_000, 90_000, 110_000]


def by_hand(rent, income, rates):
    entry, most, limit = rates
    return max(
        0,
        math.ceil(
            round(
                min(most, 0.7 * (rent - entry))
                - 0.25 * math.floor(max(0, income - limit)),
                6,
            )
        ),
    )


@pytest.mark.parametrize(
    "name, before, after", [("sibling", SOLE_1, SOLE_2), ("baby", COUPLE_0, COUPLE_1)]
)
def test_half_a_year_each(name, before, after):
    h = CASES[name]
    for pay, point in zip(PAYS, calculate_points(h, PAYS), strict=True):
        income = (pay + h.partner_wages) / 52
        hand = (
            by_hand(h.weekly_rent, income, before)
            + by_hand(h.weekly_rent, income, after)
        ) / 2
        assert point["accommodation_supplement"] / 52 == pytest.approx(
            hand, abs=0.01
        ), pay


def test_sibling_at_zero_pay():
    """$235 for two people until October and $303 for three after: $269 a week over the year."""
    (point,) = calculate_points(SIBLING, [0])
    assert point["accommodation_supplement"] == 269 * 52


def test_household_before_birth():
    h = model.before_birth(BABY, "none")
    assert (h.child_ages, h.childcare_hours, h.childcare_hourly_fee) == ([], [], 0)
    h = model.before_birth(SIBLING, "none")
    assert (h.child_ages, h.childcare_hours, h.childcare_hourly_fee) == ([3], [30], 9)


def test_only_the_supplement_changes(monkeypatch):
    for name in ("sibling", "baby"):
        h = CASES[name]
        now = calculate_points(h, PAYS)
        with monkeypatch.context() as m:
            m.setattr(model, "baby_from_october", lambda *_: None)
            was = calculate_points(h, PAYS)
        for a, b in zip(was, now, strict=True):
            a, b = a["without_benefit"], b["without_benefit"]
            moved = {k for k in a if a[k] != b[k]}
            assert moved <= {"accommodation_supplement", "net_resources"}
            assert b["net_resources"] - a["net_resources"] == pytest.approx(
                b["accommodation_supplement"] - a["accommodation_supplement"], abs=0.011
            )


def test_sole_parent_support_with_a_sibling():
    """The supplement ignores income on a main benefit, so it stays at the same half-and-half amount."""
    h = replace(SIBLING, benefit="sole_parent_support")
    for point in calculate_points(h, [0, 20_000, 40_000]):
        assert point["receiving"]["accommodation_supplement"] == 269 * 52


def test_childcare_exemption_counts_before_birth_too():
    """At $50,000 only the $20 a week ignored for the older child's fees keeps any Sole Parent Support, all year.

    That's $961 of pay a week. The benefit ends at about $956 without the $20 and $977 with it. Leaving the $20
    out of April to September alone loses that half's $235 a week, and the year's total falls to $7,878.
    """
    h = replace(SIBLING, benefit="sole_parent_support")
    for point in calculate_points(h, [50_000, 50_500]):
        assert point["receiving"]["sole_parent_support"] > 0
        assert point["receiving"]["accommodation_supplement"] == 269 * 52


def test_supplement_before_birth_when_the_benefit_ends_first():
    """Without the baby's care, the benefit ends sooner from April to September.

    A parent off the benefit in that half gets the supplement for someone off a benefit, which falls with
    pay. One flag for the whole year would pay the full amount until the benefit ended in both halves.
    """
    h = HouseholdInput(
        [40],
        [7, 0, 7, 0],
        60,
        500,
        4,
        0,
        "sole_parent_support",
        childcare_hours=[0, 50, 0, 9],
        childcare_hourly_fee=9,
    )
    below, above = (p["receiving"] for p in calculate_points(h, [49_700, 49_800]))
    assert below["sole_parent_support"] > above["sole_parent_support"] > 0
    lost = below["accommodation_supplement"] - above["accommodation_supplement"]
    assert 0 < lost < 60 * 26
