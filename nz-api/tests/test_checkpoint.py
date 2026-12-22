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
# Before the $20 childcare exemption in the sole parent benefits, and with a baby counted for the
# Accommodation Supplement all year.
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


def same(new, old):
    """Whether two rows match, allowing the older file's cent."""
    assert new.keys() == old.keys()
    return all(abs(new[k] - old[k]) < 0.0101 for k in new)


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


@pytest.mark.parametrize("name", CASES)
def test_exemption_changes_only_sole_parents_who_pay_for_childcare(name):
    assert BEFORE[name]["household"] == CASES[name]["household"]
    before = without_costs(BEFORE[name]["series"]["data"] + BEFORE[name]["extra"])
    after = without_costs(CASES[name]["series"]["data"] + CASES[name]["extra"])
    if name in BABIES:
        return
    if name not in EXEMPT:
        for old, new in zip(before, after, strict=True):
            assert same(new["without_benefit"], old["without_benefit"])
            # The older file kept a benefit's other effects after the benefit ended.
            line = "receiving" if paid(new["receiving"]) else "without_benefit"
            assert same(new["receiving"], old[line])
        return
    changed = 0
    for old, new in zip(before, after, strict=True):
        assert same(new["without_benefit"], old["without_benefit"])
        if not paid(new["receiving"]):
            assert new["receiving"] == new["without_benefit"]
        gain = (
            new["receiving"]["sole_parent_support"]
            - old["receiving"]["sole_parent_support"]
        )
        assert -0.0101 <= gain <= 0.7 * 20 * 52 + 0.01
        changed += gain > 0.0101
    assert changed


@pytest.mark.parametrize("name", sorted(BABIES))
def test_baby_changes_only_the_accommodation_supplement(name):
    before = without_costs(BEFORE[name]["series"]["data"] + BEFORE[name]["extra"])
    after = without_costs(CASES[name]["series"]["data"] + CASES[name]["extra"])
    for old, new in zip(before, after, strict=True):
        moved = {
            k
            for k, v in new["without_benefit"].items()
            if abs(v - old["without_benefit"][k]) > 0.0101
        }
        assert moved <= {"accommodation_supplement", "net_resources"}
