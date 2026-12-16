"""Displayed CliffWatch outputs on the 51-state grid (4 households x 51 states x 2 years).

Usage: <cliff-watch venv python> grid51.py <cliff-watch root> <out.jsonl>
Same households, years and series settings as attribution2/3 grid_impact.py. Appends one
JSON line per combination and skips combinations already in <out.jsonl>, so a rerun resumes.
"""
import itertools
import json
import os
import sys
import warnings

root, out = sys.argv[1:3]
sys.path.insert(0, root)
warnings.filterwarnings("ignore")
from cliff_watch.calculator import calculate_income_series, household_input_from_dict  # noqa: E402

HOUSEHOLDS = {
    "single_30": {"filing_status": "SINGLE", "people": [{"kind": "adult", "age": 30}], "rent_annual": 9600},
    "parent_30_kids_5_8": {
        "filing_status": "HEAD_OF_HOUSEHOLD",
        "people": [{"kind": "adult", "age": 30}, {"kind": "child", "age": 5}, {"kind": "child", "age": 8}],
        "rent_annual": 12000,
        "childcare_expenses": 8000,
    },
    "couple_toddler": {
        "filing_status": "JOINT",
        "people": [{"kind": "adult", "age": 35}, {"kind": "adult", "age": 33}, {"kind": "child", "age": 2}],
        "rent_annual": 15000,
        "childcare_expenses": 8000,
    },
    "age_62_pension": {"filing_status": "SINGLE", "people": [{"kind": "adult", "age": 62}], "pension_income_annual": 18000},
}
STATES = """AK AL AR AZ CA CO CT DC DE FL GA HI IA ID IL IN KS KY LA MA MD ME MI MN MO MS MT NC ND NE NH NJ NM NV NY OH OK OR PA RI SC SD TN TX UT VA VT WA WI WV WY""".split()
assert len(STATES) == 51
STATES = os.environ.get("STATES", " ".join(STATES)).split()
YEARS = [2026, 2027]

done = set()
if os.path.exists(out):
    for line in open(out):
        r = json.loads(line)
        done.add((r["household"], r["state"], r["year"]))

with open(out, "a") as handle:
    for (name, raw), state, year in itertools.product(HOUSEHOLDS.items(), STATES, YEARS):
        if (name, state, year) in done:
            continue
        payload = household_input_from_dict({"year": year, "earned_income": 0, "state": state, **raw})
        rows = calculate_income_series(payload, max_earned_income=100000, step=2500)["data"]
        keep = [
            {k: v for k, v in row.items() if isinstance(v, (int, float)) and not isinstance(v, bool)}
            for row in rows
        ]
        handle.write(json.dumps({"household": name, "state": state, "year": year, "rows": keep}) + "\n")
        handle.flush()
print("done", len(done), "already present")
