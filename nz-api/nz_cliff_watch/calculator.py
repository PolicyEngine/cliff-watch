"""Validate a household and build the income chart for the requested pay grid."""

import math
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal

from .childcare import WEEKS_PER_HALF, exact, weekly_hours_by_half, work_hours
from .config import (
    CHART_MAX_EARNINGS,
    DEDUCTIONS,
    FULL_TIME_HOURS,
    MAX_CARE_POINTS,
    MAX_CASH_ASSETS,
    MAX_DEPENDENTS,
    MAX_EARNINGS,
    MAX_HOURLY_WAGE,
    MAX_STEPS,
    STEP,
)


class InputError(ValueError):
    """A validation message safe to return to the caller."""


def number(value, name, *, minimum=0, integer=False, places=None):
    try:
        finite = type(value) in (float, int) and math.isfinite(value)
    except OverflowError:
        finite = False
    if not finite or value < minimum or (integer and type(value) is not int):
        kind = "a whole number" if integer else "a number"
        raise InputError(f"Enter {kind} of at least {minimum} for {name}.")
    if places == 0 and value != int(value):
        raise InputError(f"Enter {name} in whole dollars.")
    if places and round(value, places) != value:
        raise InputError(f"Enter {name} with no more than two decimal places.")


@dataclass(frozen=True)
class HouseholdInput:
    """Yearly pay and assets are in whole dollars. Rates, rent and hours have at most two decimals.

    Finer figures could round across a threshold.
    """

    adult_ages: list[int]
    child_ages: list[int]
    hourly_wage: float
    weekly_rent: float
    area: int
    cash_assets: float
    benefit: str = "none"
    partner_wages: float = 0
    partner_hours: float = 0
    childcare_hours: list[float] | None = None
    childcare_hourly_fee: float = 0
    partners: bool | None = None

    def __post_init__(self):
        if not isinstance(self.adult_ages, list) or len(self.adult_ages) not in (1, 2):
            raise InputError("Enter one adult or two partners.")
        couple = len(self.adult_ages) == 2
        if self.partners is not None and self.partners is not couple:
            raise InputError(
                "This draft can only model two adults if they are partners."
            )
        if not isinstance(self.child_ages, list):
            raise InputError("Enter a list of dependent children’s ages.")
        if len(self.child_ages) > MAX_DEPENDENTS:
            raise InputError(
                f"This calculator supports up to {MAX_DEPENDENTS} dependents."
            )
        for age in self.adult_ages:
            number(age, "adult age", minimum=18, integer=True)
            if age >= 65:
                raise InputError(
                    "We can't model anyone aged 65 or over yet, because we don't "
                    "include NZ Super."
                )
        for age in self.child_ages:
            number(age, "child age", integer=True)
            if age >= 18:
                raise InputError("This draft covers dependent children aged 0 to 17.")
        if self.benefit not in ("none", "jobseeker_support", "sole_parent_support"):
            raise InputError("Choose none, Jobseeker Support or Sole Parent Support.")
        # Social Security Act 2018, ss 23A–23I (from 2 November 2026).
        if self.benefit == "jobseeker_support" and any(
            age in (18, 19) for age in self.adult_ages
        ):
            raise InputError(
                "We can't model Jobseeker Support for people aged 18 or 19 yet, "
                "because it now depends on their parents' income."
            )
        if self.benefit == "sole_parent_support" and (couple or not self.child_ages):
            raise InputError(
                "This draft models Sole Parent Support for one adult with children only."
            )
        # Social Security Act 2018, s 29(d).
        if self.benefit == "sole_parent_support" and self.adult_ages[0] < 20:
            raise InputError("Sole Parent Support is only for people aged 20 or over.")
        # Social Security Act 2018, s 33. Ages are at the end of the year, so this
        # allows any household that could get it all year.
        if self.benefit == "sole_parent_support" and min(self.child_ages) >= 14:
            raise InputError(
                "Sole Parent Support ends when the youngest child turns 14. "
                "Choose Jobseeker Support instead."
            )
        # A first child changes a couple's rate. A baby changes which benefit a single
        # parent gets, unless they already have a child under 14. The benefits here
        # count every child all year.
        older = [age for age in self.child_ages if age > 0]
        if (
            self.benefit != "none"
            and 0 in self.child_ages
            and (not older or (not couple and min(older) >= 14))
        ):
            raise InputError(
                "We can't model a main benefit yet for this family, because the "
                "benefit changes when the baby is born."
            )
        number(self.hourly_wage, "hourly wage", minimum=0.01, places=2)
        if self.hourly_wage > MAX_HOURLY_WAGE:
            raise InputError(f"Enter an hourly wage up to ${MAX_HOURLY_WAGE:,}.")
        number(self.area, "Accommodation Supplement area", minimum=1, integer=True)
        if self.area > 4:
            raise InputError("Enter an Accommodation Supplement area from 1 to 4.")
        for key, places in {
            "weekly_rent": 2,
            "cash_assets": 0,
            "partner_wages": 0,
            "partner_hours": 2,
        }.items():
            number(getattr(self, key), key.replace("_", " "), places=places)
        if self.cash_assets > MAX_CASH_ASSETS:
            raise InputError(f"Enter cash assets up to ${MAX_CASH_ASSETS:,}.")
        if self.partner_wages > CHART_MAX_EARNINGS:
            raise InputError(f"Enter partner wages up to ${CHART_MAX_EARNINGS:,}.")
        if self.weekly_rent > 100_000:
            raise InputError("Enter no more than $100,000 a week for rent.")
        if self.partner_hours > 168:
            raise InputError("Enter no more than 168 hours a week for the partner.")
        if not couple and (self.partner_wages or self.partner_hours):
            raise InputError("Add a partner before entering their pay or hours.")
        if self.partner_wages and self.child_ages and not self.partner_hours:
            raise InputError(
                "Enter the working partner’s weekly hours for the Minimum Family Tax Credit."
            )
        if self.partner_hours and not self.partner_wages:
            raise InputError("Enter the partner’s wages for those work hours.")
        if self.childcare_hours is None:
            object.__setattr__(self, "childcare_hours", [0] * len(self.child_ages))
        if not isinstance(self.childcare_hours, list) or len(
            self.childcare_hours
        ) != len(self.child_ages):
            raise InputError("Enter one number of childcare hours per child.")
        for age, hours in zip(self.child_ages, self.childcare_hours):
            number(hours, "weekly childcare hours", places=2)
            if hours and not 3 <= hours <= 80:
                raise InputError("Enter zero or 3 to 80 hours of childcare a week.")
            if hours and age >= 5:
                raise InputError("Enter childcare hours only for children under 5.")
        fee = self.childcare_hourly_fee
        paid = any(self.childcare_hours)
        if type(fee) not in (int, float) or (
            (paid or fee != 0) and not 0.01 <= fee <= 200
        ):
            raise InputError("Enter a childcare fee from $0.01 to $200 an hour.")
        number(fee, "the childcare fee", places=2)
        if fee and not paid:
            raise InputError("Enter paid childcare hours with the childcare fee.")


def household_costs(h):
    paid_hours = WEEKS_PER_HALF * sum(weekly_hours_by_half(h))
    return {
        "rent": round(h.weekly_rent * 52, 2),
        "childcare": round(float(h.childcare_hourly_fee * paid_hours), 2),
    }


def cents(amount):
    """Round to cents, half a cent up. Rounding to 8 decimals first removes any binary error."""
    amount = Decimal(repr(round(float(amount), 8)))
    return float(amount.quantize(Decimal("0.01"), ROUND_HALF_UP))


def make_rows(h, wages, scenario):
    lines, payments = scenario.amounts, scenario.childcare
    if not all(math.isfinite(x) for column in lines.values() for x in column):
        raise InputError(
            "The NZ model could not calculate this household. Check the amounts entered."
        )

    costs = household_costs(h)
    rows = []
    for i, wage in enumerate(wages):
        # Round the displayed lines once, then balance in cents.
        row = {name: cents(column[i]) for name, column in lines.items()}
        row.update(earned_income=wage, partner_wages=round(h.partner_wages, 2))
        row["net_resources"] = round(
            sum(-v if k in DEDUCTIONS else v for k, v in row.items()), 2
        )
        # Keep the checkpoint balance on the wire. The chart deducts both costs.
        row["household_costs"] = costs.copy()
        if payments is not None:
            year = payments[i]
            row["childcare_hourly_rate"] = float(year.second_half.rate)
            row["childcare_rate_capped"] = year.second_half.capped
            if 0 in h.child_ages and year.first_half:
                row["childcare_hourly_rate_before_birth"] = float(year.first_half.rate)
                row["childcare_rate_capped_before_birth"] = year.first_half.capped
        rows.append(row)
    return rows


def calculate_income_series(
    household, *, min_earned_income=0, max_earned_income=MAX_EARNINGS, step=STEP
):
    number(min_earned_income, "starting pay", integer=True)
    number(max_earned_income, "ending pay", integer=True)
    number(step, "pay step", integer=True, minimum=1)
    if max_earned_income < min_earned_income:
        raise InputError("Ending pay must be at least the starting pay.")
    if max_earned_income > CHART_MAX_EARNINGS:
        raise InputError(f"Enter ending pay up to ${CHART_MAX_EARNINGS:,}.")
    if max_earned_income - min_earned_income > MAX_STEPS * step:
        raise InputError(
            "Use a wider pay step or a shorter range (up to 2,001 points)."
        )
    in_care = sum(1 for hours in household.childcare_hours if hours)
    points = -(-(max_earned_income - min_earned_income) // step) + 1
    if in_care * points > MAX_CARE_POINTS:
        raise InputError(
            f"Use a wider pay step or a shorter range (up to {MAX_CARE_POINTS // in_care:,} "
            "points for this many children in paid care)."
        )
    wages = [*range(min_earned_income, max_earned_income, step), max_earned_income]
    return {"data": calculate_points(household, wages), "step_annual": step}


def all_full_time(h, pay):
    """Whether every adult works full time, which rules out Jobseeker Support.

    It's only for people not in full-time employment, which is 30 hours a week or more: Social
    Security Act 2018, ss 20(a) and 21(1)(a) and Schedule 2. Either partner can apply for a couple,
    so a couple loses it only when both work full time.
    """
    hours = [work_hours(h, pay)]
    if len(h.adult_ages) == 2:
        hours.append(exact(h.partner_hours))
    return min(hours) >= FULL_TIME_HOURS


def calculate_points(household, wages):
    """Calculate both lines on the same grid, including any extra boundary probes."""
    # Metadata and bad requests do not need to load the tax model.
    from .model import calculate_benefits

    benefit = household.benefit
    rows = {
        name: make_rows(household, wages, scenario)
        for name, scenario in calculate_benefits(household, wages).items()
    }
    off, on = rows["none"], rows[benefit]
    if (
        benefit != "none"
        and wages[0] == 0
        and household.partner_wages == 0
        and on[0][benefit] == 0
    ):
        raise InputError(
            "The model pays no main benefit for this household even at zero wages. "
            "Check the adult’s age and selected benefit."
        )
    points = []
    for pay, receiving, without in zip(wages, on, off):
        # Once the benefit has ended, nothing that depends on it is paid either. Rows are in whole
        # cents, so a benefit under a cent a year has ended: see model.is_paid.
        if not receiving.get(benefit) or (
            benefit == "jobseeker_support" and all_full_time(household, pay)
        ):
            receiving = without
        # Compare pre-cost balances. A tie keeps the original primary row.
        paid = (
            receiving is not without
            and receiving["net_resources"] >= without["net_resources"]
        )
        chosen = receiving if paid else without
        points.append(
            dict(
                **chosen,
                receiving=receiving,
                without_benefit=without,
                on_benefit=paid,
            )
        )
    return points
