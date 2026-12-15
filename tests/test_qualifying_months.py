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

from cliff_watch.calculator import (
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
    "Texas parent of children 7 and 10": (
        {"state": "TX", "people": [_adult(35), _child(7), _child(10)]},
        "free_school_meals",
        41_000,
    ),
}


@pytest.mark.parametrize("raw, program, all_year_wages", CASES.values(), ids=CASES.keys())
def test_a_family_with_snap_from_october_gets_three_twelfths(
    raw, program, all_year_wages
):
    series = calculate_income_series(
        household_input_from_dict({"year": 2026, **raw}),
        min_earned_income=all_year_wages,
        max_earned_income=all_year_wages + 5_000,
        step=500,
    )["data"]
    year_of_program = series[0][program]
    assert series[0]["snap"] > 0
    assert year_of_program > 0

    shares = [round(point[program] / year_of_program, 3) for point in series]
    # A year, then three twelfths, then nothing, as wages rise.
    assert list(dict.fromkeys(shares)) == [1, 0.25, 0]
    for point, share in zip(series, shares):
        assert (point["snap"] > 0) == (share > 0), point["earned_income"]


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
