"""Synthetic scenarios for regression checks."""

from dataclasses import replace

from nz_cliff_watch.calculator import HouseholdInput

SOLE = HouseholdInput([35], [2, 7], 25, 450, 1, 2000, "sole_parent_support")
SINGLE = HouseholdInput([30], [], 25, 200, 2, 2000, "jobseeker_support")
COUPLE = HouseholdInput([35, 33], [2, 7], 25, 450, 1, 2000, partners=True)
FAMILIES = (SOLE, SINGLE, COUPLE)

EXAMPLE = HouseholdInput(
    [30],
    [2],
    35,
    600,
    1,
    0,
    "sole_parent_support",
    childcare_hours=[30],
    childcare_hourly_fee=9,
)
TWO = HouseholdInput(
    [35],
    [2, 7],
    25,
    450,
    1,
    2000,
    "sole_parent_support",
    childcare_hours=[20.5, 0],
    childcare_hourly_fee=8,
)
THREE = HouseholdInput(
    [33],
    [1, 4, 9],
    30,
    500,
    2,
    0,
    "sole_parent_support",
    childcare_hours=[15, 12, 0],
    childcare_hourly_fee=10,
)
PARTNERS = HouseholdInput(
    [35, 33],
    [2],
    25,
    450,
    1,
    2000,
    "jobseeker_support",
    partner_wages=20000,
    partner_hours=14,
    childcare_hours=[25],
    childcare_hourly_fee=9,
)
REVIEW = HouseholdInput(
    [30], [1, 4], 25, 650, 1, 0, childcare_hours=[30, 30], childcare_hourly_fee=9
)
# The page's two households with a baby
BABY = replace(
    PARTNERS,
    child_ages=[0],
    hourly_wage=35,
    benefit="none",
    partner_wages=80000,
    partner_hours=40,
    childcare_hours=[45],
    childcare_hourly_fee=10,
)
SIBLING = replace(EXAMPLE, child_ages=[0, 3], childcare_hours=[0, 30], benefit="none")
