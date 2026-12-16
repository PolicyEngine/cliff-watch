"""Head Start, Early Head Start and school meals cover the months a family qualifies.

USDA updates SNAP's income limits each October, so a family just past the limits that
apply in January gets SNAP from October to December only. If SNAP is the family's
only route into one of these programs, policyengine-us counts three twelfths of a
year of it (PolicyEngine/policyengine-us#10766). Earlier engines counted the whole
year, and CliffWatch explained those values in a note under the chart.
"""

from __future__ import annotations

import pytest

pytest.importorskip("policyengine_us")

from policyengine_us import Simulation

from cliff_watch.calculator import (
    build_household_situation,
    calculate_household,
    calculate_income_series,
    household_input_from_dict,
)


def _adult(age):
    return {"kind": "adult", "age": age}


def _child(age):
    return {"kind": "child", "age": age}


# Each household, the program, and a wage where the family gets SNAP in every month.
CASES = {
    "Georgia parent of a 4-year-old": (
        {"state": "GA", "zip": "30303", "people": [_adult(30), _child(4)]},
        "head_start",
        26_000,
    ),
    "Nevada couple with a 1-year-old": (
        {
            "state": "NV",
            "marital_status": "MARRIED",
            "people": [_adult(30), _adult(30), _child(1)],
        },
        "early_head_start",
        41_000,
    ),
    "Florida parent of children 7 and 10": (
        {"state": "FL", "people": [_adult(35), _child(7), _child(10)]},
        "free_school_meals",
        41_000,
    ),
}


@pytest.mark.parametrize(
    "raw, program, all_year_wages", CASES.values(), ids=CASES.keys()
)
def test_a_family_with_snap_from_october_gets_three_twelfths(
    raw, program, all_year_wages
):
    series = calculate_income_series(
        household_input_from_dict({"year": 2026, **raw}),
        min_earned_income=all_year_wages,
        max_earned_income=all_year_wages + 5_000,
        step=500,
    )["data"]
    assert series[0]["snap"] > 0
    assert series[-1]["snap"] == 0
    with_snap, without_snap = series[0][program], series[-1][program]
    if program == "free_school_meals":
        # These wages still qualify the family for reduced-price meals.
        assert with_snap > without_snap > 0
    else:
        assert with_snap > without_snap == 0

    shares = [
        round((point[program] - without_snap) / (with_snap - without_snap), 3)
        for point in series
    ]
    # SNAP's whole effect, then three twelfths of it, then none, as wages rise.
    assert list(dict.fromkeys(shares)) == [1, 0.25, 0]
    for point, share in zip(series, shares):
        assert (point["snap"] > 0) == (share > 0), point["earned_income"]


@pytest.mark.parametrize("wage, has_free_meals", [(43_000, True), (46_000, False)])
def test_the_school_meals_line_holds_free_and_reduced_price_meals(wage, has_free_meals):
    """At $43,000, SNAP from October brings three months of free meals after nine of
    reduced-price ones. At $46,000 the family gets no SNAP and only reduced-price
    meals. The two split the engine's one net subsidy."""
    payload = household_input_from_dict(
        {
            "year": 2026,
            "state": "FL",
            "earned_income": wage,
            "people": [_adult(35), _child(7), _child(10)],
        }
    )
    simulation = Simulation(situation=build_household_situation(payload))
    free, reduced, net_subsidy = (
        float(simulation.calculate(variable, 2026, map_to="household")[0])
        for variable in (
            "free_school_meals",
            "reduced_price_school_meals",
            "school_meal_net_subsidy",
        )
    )
    assert (free > 0) == has_free_meals
    assert reduced > 0
    point = calculate_income_series(
        payload, min_earned_income=wage, max_earned_income=wage + 500, step=500
    )["data"][0]
    for value in (
        point["free_school_meals"],
        calculate_household(payload)["programs"]["free_school_meals"],
    ):
        assert value == pytest.approx(net_subsidy, abs=0.01)


def test_school_meals_end_once_a_family_passes_every_income_test():
    """policyengine-us gives free school meals to any child marked as enrolled in Head
    Start, so an enrollment input would hold them at every wage."""
    [low, high] = calculate_income_series(
        household_input_from_dict(
            {
                "year": 2026,
                "state": "TX",
                "people": [_adult(35), _child(4), _child(7)],
            }
        ),
        min_earned_income=20_000,
        max_earned_income=90_000,
        step=70_000,
    )["data"]
    assert low["free_school_meals"] > 0
    assert low["head_start"] > 0
    assert high["free_school_meals"] == 0
    assert high["head_start"] == 0
