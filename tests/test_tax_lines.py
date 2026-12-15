"""Local taxes, local credits and state payroll contributions sit on the chart's state
and local lines.

policyengine-us keeps a place's income, wage and occupational taxes apart from its
state's, counts state payroll contributions in employee payroll tax beside Social
Security and Medicare, and counts all of them in a household's total tax. CliffWatch
takes the federal line as that total less the state and local line, so a tax missing
from the second would show as a federal tax.
"""

from __future__ import annotations

import warnings

import pytest

warnings.filterwarnings("ignore")
pytest.importorskip("policyengine_us")

from policyengine_us import Simulation

from cliff_watch.calculator import (
    build_household_situation,
    calculate_household,
    calculate_income_series,
    household_input_from_dict,
)

YEAR = 2026
FEDERAL = (
    "employee_social_security_tax",
    "employee_medicare_tax",
    "additional_medicare_tax",
    "self_employment_tax",
    "income_tax_before_refundable_credits",
    "dependent_income_tax",
    "flat_tax",
)
PLACES = {
    "New York City": ("NY", "10001"),
    "Yonkers": ("NY", "10701"),
    "Baltimore": ("MD", "21201"),
    "Silver Spring, Montgomery County": ("MD", "20901"),
    "Indianapolis": ("IN", "46204"),
    "Philadelphia": ("PA", "19103"),
    "Louisville": ("KY", "40202"),
    "Denver": ("CO", "80202"),
    "Portland": ("OR", "97201"),
    "Dallas": ("TX", "75201"),
    "Los Angeles": ("CA", "90012"),
    "Honolulu": ("HI", "96813"),
    "Newark": ("NJ", "07102"),
    "Seattle": ("WA", "98104"),
}


def _payload(state, zip_code, earned_income=0):
    return household_input_from_dict(
        {
            "year": YEAR,
            "state": state,
            "zip": zip_code,
            "earned_income": earned_income,
            "filing_status": "HEAD_OF_HOUSEHOLD",
            "people": [{"kind": "adult", "age": 35}, {"kind": "child", "age": 3}],
        }
    )


def _engine_total(simulation, variables):
    return sum(
        float(simulation.calculate(variable, YEAR, map_to="household")[0])
        for variable in variables
    )


@pytest.mark.parametrize("state, zip_code", PLACES.values(), ids=PLACES.keys())
def test_the_federal_line_holds_only_federal_taxes(state, zip_code):
    series = calculate_income_series(
        _payload(state, zip_code), max_earned_income=90_000, step=30_000
    )["data"]
    for point in series:
        payload = _payload(state, zip_code, point["earned_income"])
        federal = _engine_total(
            Simulation(situation=build_household_situation(payload)), FEDERAL
        )
        totals = calculate_household(payload)["totals"]
        for lines in (point, totals):
            assert lines["federal_taxes_before_refundable_credits"] == pytest.approx(
                federal, abs=0.05
            )
            assert lines["taxes"] == pytest.approx(
                lines["federal_taxes_before_refundable_credits"]
                + lines["state_taxes_before_refundable_credits"],
                abs=0.02,
            )


@pytest.mark.parametrize(
    "state, zip_code, local_tax, local_credit",
    [
        (
            "NY",
            "10001",
            "nyc_income_tax_before_refundable_credits",
            "nyc_refundable_credits",
        ),
        (
            "MD",
            "20901",
            "md_local_income_tax_before_refundable_credits",
            "md_montgomery_eitc",
        ),
    ],
)
def test_the_state_and_local_lines_hold_local_taxes_and_credits(
    state, zip_code, local_tax, local_credit
):
    """At $20,000 the parent gets a local credit, and at $60,000 they owe local tax."""
    low, high = (
        (
            calculate_household(payload),
            Simulation(situation=build_household_situation(payload)),
        )
        for payload in (_payload(state, zip_code, wage) for wage in (20_000, 60_000))
    )
    series = {
        point["earned_income"]: point
        for point in calculate_income_series(
            _payload(state, zip_code),
            min_earned_income=20_000,
            max_earned_income=60_000,
            step=40_000,
        )["data"]
    }
    household, simulation = low
    credit = _engine_total(simulation, [local_credit])
    assert credit > 0
    for lines in (household["programs"], series[20_000]):
        assert lines["state_refundable_credits"] == pytest.approx(
            credit
            + _engine_total(simulation, ["household_refundable_state_tax_credits"]),
            abs=0.05,
        )
    household, simulation = high
    tax = _engine_total(simulation, [local_tax])
    assert tax > 0
    for lines in (household["totals"], series[60_000]):
        assert lines["state_taxes_before_refundable_credits"] == pytest.approx(
            tax
            + _engine_total(
                simulation,
                [
                    "household_state_tax_before_refundable_credits",
                    "employee_state_payroll_tax",
                ],
            ),
            abs=0.05,
        )


@pytest.mark.parametrize(
    "state, zip_code, contribution",
    [
        ("CA", "90012", "ca_employee_state_payroll_tax"),
        ("HI", "96813", "hi_employee_state_payroll_tax"),
    ],
)
def test_the_state_and_local_line_holds_state_payroll_contributions(
    state, zip_code, contribution
):
    """California's State Disability Insurance and Hawaii's Temporary Disability
    Insurance come out of wages, so a $60,000 earner pays each."""
    payload = _payload(state, zip_code, 60_000)
    simulation = Simulation(situation=build_household_situation(payload))
    paid = _engine_total(simulation, [contribution])
    assert paid > 0
    point = calculate_income_series(
        payload, min_earned_income=60_000, max_earned_income=60_500, step=500
    )["data"][0]
    for lines in (calculate_household(payload)["totals"], point):
        assert lines["state_taxes_before_refundable_credits"] == pytest.approx(
            paid
            + _engine_total(
                simulation, ["household_state_tax_before_refundable_credits"]
            ),
            abs=0.05,
        )
