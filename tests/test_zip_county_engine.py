"""The ZIP's county through policyengine-us.

The household is the single parent in Cambridge, Massachusetts, whose chart showed
Barnstable County's benchmark premiums before the API read the ZIP.
"""

from __future__ import annotations

import pytest

pytest.importorskip("policyengine_us")

from policyengine_us import Simulation

from api._shared import _series_cached, compute_series
from cliff_watch.calculator import (
    build_household_situation,
    calculate_household,
    calculate_income_series,
    household_input_from_dict,
)
from cliff_watch.zip_county import _table

YEAR = 2026
MAX_EARNINGS = 60_000
STEP = 2_500


def _payload(**overrides):
    return household_input_from_dict(
        {
            "state": "MA",
            "earned_income": 0,
            "year": YEAR,
            "marital_status": "UNMARRIED",
            "people": [
                {"kind": "adult", "age": 33},
                {"kind": "child", "age": 6},
                {"kind": "child", "age": 10},
            ],
            **overrides,
        }
    )


def _series(payload):
    return calculate_income_series(payload, max_earned_income=MAX_EARNINGS, step=STEP)


def _engine_values(payload, *variables):
    simulation = Simulation(situation=build_household_situation(payload))
    return {
        variable: simulation.calculate(variable, YEAR).tolist()[0]
        for variable in variables
    }


@pytest.fixture(scope="module")
def zip_only_series():
    return _series(_payload(zip="02139"))


def test_middlesex_zip_gives_the_same_series_as_the_explicit_county(
    zip_only_series,
) -> None:
    explicit = _series(_payload(zip="02139", county="MIDDLESEX_COUNTY_MA"))

    assert zip_only_series["data"] == explicit["data"]


def test_a_single_calculation_reports_the_county_and_zip_it_used() -> None:
    from_zip = calculate_household(_payload(earned_income=30_000, zip="02139"))
    named = calculate_household(
        _payload(earned_income=30_000, zip="02139", county="MIDDLESEX_COUNTY_MA")
    )
    no_zip = calculate_household(_payload(earned_income=30_000))

    assert from_zip == named
    assert from_zip["input"]["county"] == "MIDDLESEX_COUNTY_MA"
    assert from_zip["input"]["zip"] == "02139"
    assert no_zip["input"]["county"] is None
    assert no_zip["input"]["zip"] is None


def test_the_series_differs_from_the_state_default_county(zip_only_series) -> None:
    """The negative control: this household's chart does depend on its county."""
    no_county = _series(_payload())

    assert zip_only_series["data"] != no_county["data"]
    assert any(
        with_zip["aca_ptc"] != without["aca_ptc"]
        for with_zip, without in zip(
            zip_only_series["data"], no_county["data"], strict=True
        )
    )


def test_naming_the_default_county_reproduces_the_old_series() -> None:
    """A ZIP changes this series only through the county it resolves to."""
    old_behaviour = _series(_payload())
    named = _series(_payload(zip="02139", county="BARNSTABLE_COUNTY_MA"))

    assert named["data"] == old_behaviour["data"]


def test_engine_reads_the_zips_county_and_rating_area() -> None:
    no_county = _engine_values(_payload(), "county_str", "slcsp_rating_area")
    from_zip = _engine_values(_payload(zip="02139"), "county_str", "slcsp_rating_area")

    assert no_county["county_str"] == "BARNSTABLE_COUNTY_MA"
    assert from_zip["county_str"] == "MIDDLESEX_COUNTY_MA"
    assert no_county["slcsp_rating_area"] == 7
    # CMS puts Middlesex County in rating area 5 from 2026; it was in area 3 before.
    assert from_zip["slcsp_rating_area"] == 5


@pytest.mark.parametrize(
    ("zip_code", "rating_area"),
    [("90802", 15), ("91001", 15), ("93534", 15), ("90001", 16), ("90210", 16)],
)
def test_los_angeles_county_rating_area_reads_the_zip(zip_code, rating_area) -> None:
    values = _engine_values(
        _payload(state="CA", zip=zip_code), "county_str", "slcsp_rating_area"
    )
    assert values["county_str"] == "LOS_ANGELES_COUNTY_CA"
    assert values["slcsp_rating_area"] == rating_area


def test_api_series_reports_the_location_it_used() -> None:
    response = compute_series(
        _payload(zip="02467"), max_earned_income=20_000, step=5_000
    )
    location = response["location"]

    assert location["zip"] == "02467"
    assert location["county"] == "MIDDLESEX_COUNTY_MA"
    assert location["county_name"] == "Middlesex County"
    assert location["source"] == "zip"
    assert [county["code"] for county in location["counties"]] == [
        "MIDDLESEX_COUNTY_MA",
        "NORFOLK_COUNTY_MA",
        "SUFFOLK_COUNTY_MA",
    ]


def test_api_series_cache_keeps_zips_apart(zip_only_series) -> None:
    """Payloads that differ only in the ZIP must not share a cached series.

    Cambridge (Middlesex) and Hyannis (Barnstable) give this household different
    series, so a cache key without the ZIP would hand the second call the first's.
    """
    _series_cached.cache_clear()
    cambridge = compute_series(
        _payload(zip="02139"), max_earned_income=MAX_EARNINGS, step=STEP
    )
    hyannis = compute_series(
        _payload(zip="02601"), max_earned_income=MAX_EARNINGS, step=STEP
    )

    assert cambridge["location"]["county"] == "MIDDLESEX_COUNTY_MA"
    assert hyannis["location"]["county"] == "BARNSTABLE_COUNTY_MA"
    assert cambridge["data"] == zip_only_series["data"]
    assert hyannis["data"] == _series(_payload(zip="02601"))["data"]
    assert cambridge["data"] != hyannis["data"]


# Housing assistance: CliffWatch has no input for whether a household holds a
# voucher (#30), and its rent field also takes mortgage payments, so no household
# takes one up. The engine still computes the subsidy, which is the control.


@pytest.mark.parametrize(
    ("state", "zip_code", "county"),
    [
        ("CA", "90802", None),
        ("TX", "75201", None),
        ("TX", "77002", None),
        ("KS", "67202", None),
        ("CA", None, "LOS_ANGELES_COUNTY_CA"),
    ],
)
def test_no_household_takes_up_the_voucher_the_engine_computes(
    state, zip_code, county
) -> None:
    values = _engine_values(
        _payload(
            state=state,
            zip=zip_code,
            county=county,
            earned_income=30_000,
            rent_annual=24_000,
        ),
        "hud_hap",
        "housing_assistance",
    )
    assert values["hud_hap"] > 0
    assert values["housing_assistance"] == 0


# ACA rating areas: policyengine-us joins the county's code to its rating-area files
# by exact name and gives rating area 1 to a county the join misses. Earlier engines
# missed 32 counties, and CliffWatch sent 31 of them their rating area.


def test_the_engine_has_a_rating_area_row_for_every_county() -> None:
    from policyengine_us.parameters.gov.hhs.medicaid.geography import (
        aca_rating_area_corrections as corrections,
    )
    from policyengine_us.parameters.gov.hhs.medicaid.geography import (
        aca_rating_areas as base,
    )

    rows = set(base["county"]) | set(
        corrections.loc[corrections["start_year"] <= YEAR, "county"]
    )
    assert set(_table().codes) - rows == set()


def test_the_first_reviews_baylor_household_reads_rating_area_24() -> None:
    values = _engine_values(
        _payload(state="TX", zip="76380", earned_income=30_000),
        "county_str",
        "slcsp_rating_area",
    )
    assert values == {"county_str": "BAYLOR_COUNTY_TX", "slcsp_rating_area": 24}


def test_the_engine_has_a_benchmark_premium_for_every_county() -> None:
    """A county with no benchmark would show no premium tax credit at any wage.

    Earlier engines lacked one for Calhoun and Edgefield in South Carolina and Gulf in
    Florida, and the page said so.
    """
    codes = _table().codes
    groups = ("tax_units", "families", "spm_units", "marital_units")
    situation = {"people": {}, "households": {}, **{group: {} for group in groups}}
    for index, code in enumerate(codes):
        person = f"person_{index}"
        situation["people"][person] = {
            "age": {YEAR: 40},
            "employment_income": {YEAR: 60_000},
        }
        situation["households"][f"household_{index}"] = {
            "members": [person],
            "state_name": {YEAR: code.rsplit("_", 1)[1]},
            "county": {YEAR: code},
        }
        for group in groups:
            situation[group][f"{group}_{index}"] = {"members": [person]}

    simulation = Simulation(situation=situation)
    benchmark = simulation.calculate("slcsp", YEAR, map_to="household")

    assert len(benchmark) == len(codes)
    assert [
        code for code, premium in zip(codes, benchmark, strict=True) if premium <= 0
    ] == []
