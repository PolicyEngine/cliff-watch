"""The published rows, at the default grid and the US chart refinement windows."""

import gzip
import json
from pathlib import Path

import pytest

from api._shared import series
from nz_cliff_watch.calculator import HouseholdInput, calculate_points


def load(name):
    return json.loads(gzip.decompress(Path(__file__).with_name(name).read_bytes()))


CASES = load("checkpoint.json.gz")
# Before the six corrections that the README lists.
# Saved when the tax model stored amounts in 32 bits, so a line can be a cent out.
BEFORE = load("789e139.json.gz")
EXEMPT = {"example", "two", "three"}
BABIES = {"baby", "sibling"}


def test_checkpoint_households():
    assert sorted(CASES) == [
        "baby",
        "capped",
        "couple",
        "example",
        "partners",
        "review",
        "sibling",
        "single",
        "sole",
        "three",
        "two",
    ]


# Adult 1's pay at the start of each saved cliff window, which has 11 points.
WINDOWS = {
    "example": [58250, 106750, 115750],
    "two": [67250],
    "three": [75250],
    "partners": [38250, 86750, 95750, 104750],
    "review": [67250],
    "baby": [26750, 35750, 44750],
    "sibling": [58250, 67250, 106750, 115750],
    "capped": [106750, 115750],
}


@pytest.mark.parametrize("name", CASES)
def test_checkpoint_covers_the_grid_and_every_cliff_window(name):
    pays = [point["earned_income"] for point in CASES[name]["series"]["data"]]
    assert pays == list(range(0, 120_001, 500))
    extra = [point["earned_income"] for point in CASES[name]["extra"]]
    assert extra == [
        start + 100 * i for start in WINDOWS.get(name, []) for i in range(11)
    ]


def as_wire(result):
    # JSON represents each scenario independently even when the model reuses
    # one dict for both keys in the absence of a named benefit.
    return json.loads(json.dumps(result, allow_nan=False))


def check_costs(points, h):
    fees = sum(
        hours * h.childcare_hourly_fee * (26 if age == 0 else 52)
        for age, hours in zip(h.child_ages, h.childcare_hours, strict=True)
    )
    expected = {"rent": round(h.weekly_rent * 52, 2), "childcare": round(fees, 2)}
    for point in points:
        for row in (point, point["receiving"], point["without_benefit"]):
            assert row["household_costs"] == expected


def check_points(points, expected_points, h):
    for point, expected in zip(points, expected_points, strict=True):
        if not any(h.childcare_hours):
            assert point["childcare_subsidy"] == 0
        assert point == expected


@pytest.mark.parametrize("name", CASES)
def test_matches_checkpoint(name, monkeypatch):
    case = CASES[name]
    # Exact wire values include the joined row, receiving and without_benefit,
    # every programme, both deductions, net income and all childcare rates.
    h = HouseholdInput(**case["household"])
    if not any(h.childcare_hours):
        # The no-care baseline must work even when the engine is unavailable.
        monkeypatch.setenv("NZ_AXIOM_ENGINE", "missing-engine")
    actual = as_wire(series({"household": case["household"]}))
    assert actual["step_annual"] == case["series"]["step_annual"]
    check_points(actual["data"], case["series"]["data"], h)
    if case["extra"]:
        wages = [point["earned_income"] for point in case["extra"]]
        extra = as_wire(calculate_points(h, wages))
        check_points(extra, case["extra"], h)


def paid(row):
    return row["jobseeker_support"] > 0 or row["sole_parent_support"] > 0


def without_costs(points):
    return [
        {
            k: {x: y for x, y in v.items() if x != "household_costs"}
            if isinstance(v, dict)
            else v
            for k, v in point.items()
            if k != "household_costs"
        }
        for point in points
    ]


@pytest.mark.parametrize("name", CASES)
def test_costs(name):
    case = CASES[name]
    check_costs(
        [*case["series"]["data"], *case["extra"]], HouseholdInput(**case["household"])
    )


def moved(new, old):
    return {k for k in new if abs(new[k] - old[k]) >= 0.0101}


def check_hours(new, old, h):
    """Part hours of care or work round up, by under an hour a week for each child in care."""
    in_care = sum(1 for hours in h.childcare_hours if hours)
    gain = new["childcare_subsidy"] - old["childcare_subsidy"]
    assert -0.0101 <= gain <= in_care * 52 * 6.72 + 0.01
    # FamilyBoost refunds 40% of the fees left to pay, so it falls when the subsidy rises.
    refund = old["familyboost_tax_credit"] - new["familyboost_tax_credit"]
    assert -0.0101 <= refund <= 0.4 * gain + 0.0201


@pytest.mark.parametrize("name", CASES)
def test_only_the_corrections_change_the_older_file(name):
    """The README lists all six."""
    assert BEFORE[name]["household"] == CASES[name]["household"]
    h = HouseholdInput(**CASES[name]["household"])
    before = without_costs(BEFORE[name]["series"]["data"] + BEFORE[name]["extra"])
    after = without_costs(CASES[name]["series"]["data"] + CASES[name]["extra"])
    allowed = {"net_resources"}
    if any(h.childcare_hours):
        allowed |= {"childcare_subsidy", "familyboost_tax_credit"}
    if name in BABIES:
        allowed |= {"accommodation_supplement"}
    # The $20 childcare exemption in some households, and then the cents of the year's income.
    most = 0.7 * (52 * 20 + 1) if name in EXEMPT else 0
    raised = 0
    for old, new in zip(before, after, strict=True):
        assert moved(new["without_benefit"], old["without_benefit"]) <= allowed
        check_hours(new["without_benefit"], old["without_benefit"], h)
        new_on, old_on = new["receiving"], old["receiving"]
        if not paid(new_on):
            assert new_on == new["without_benefit"]
            continue
        check_hours(new_on, old_on, h)
        winter = new_on["winter_energy_payment"] - old_on["winter_energy_payment"]
        assert round(winter, 2) == (0.12 if name == "single" else 0.04)
        gain = new_on["sole_parent_support"] - old_on["sole_parent_support"]
        assert -0.0101 <= gain <= most + 0.01
        raised += gain > 0.71
        if h.benefit == "jobseeker_support":
            assert moved(new_on, old_on) <= allowed | {"winter_energy_payment"}
    assert (raised > 0) == (name in EXEMPT)
