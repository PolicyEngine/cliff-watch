"""Rebuild checkpoint.json.gz with this calculator."""

import gzip
import json
from dataclasses import asdict, replace
from pathlib import Path

from nz_cliff_watch.calculator import calculate_income_series, calculate_points
from tests.families import (
    BABY,
    COUPLE,
    EXAMPLE,
    PARTNERS,
    REVIEW,
    SIBLING,
    SINGLE,
    SOLE,
    THREE,
    TWO,
)

# Adult 1 pay at the start of each US refinement window, before fixed pay.
CASES = {
    "sole": (SOLE, []),
    "single": (SINGLE, []),
    "couple": (COUPLE, []),
    "example": (EXAMPLE, [58250, 106750, 115750]),
    "two": (TWO, [67250]),
    "three": (THREE, [75250]),
    "partners": (PARTNERS, [38250, 86750, 95750, 104750]),
    "review": (REVIEW, [67250]),
    "baby": (BABY, [26750, 35750, 44750]),
    "sibling": (SIBLING, [58250, 67250, 106750, 115750]),
    "capped": (
        replace(EXAMPLE, childcare_hourly_fee=5.40, benefit="none"),
        [106750, 115750],
    ),
}


def generate():
    result = {}
    for name, (h, starts) in CASES.items():
        wages = [pay for start in starts for pay in range(start, start + 1001, 100)]
        result[name] = {
            "household": asdict(h),
            "series": calculate_income_series(h),
            "extra": calculate_points(h, wages) if wages else [],
        }
    return result


if __name__ == "__main__":
    target = Path(__file__).with_name("checkpoint.json.gz")
    target.write_bytes(gzip.compress(json.dumps(generate()).encode(), mtime=0))
    print("Wrote", target)
