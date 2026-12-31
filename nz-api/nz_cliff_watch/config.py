PERIOD = "2027"
MODEL_COMMIT = "121464bc"
CHILDCARE_EXEMPTION = 20  # Dollars per week
FULL_TIME_HOURS = 30  # A week: Social Security Act 2018, Schedule 2
WINTER_WEEKS = 22  # Instalments of the Winter Energy Payment: s 74(1)(a)
MAX_EARNINGS = 120_000
STEP = 500
MAX_DEPENDENTS = 6
MAX_STEPS = 2_000
# Pay points times children in paid care. More could pass the 60-second limit.
MAX_CARE_POINTS = 2_500
CHART_MAX_EARNINGS = MAX_STEPS * STEP
MAX_HOURLY_WAGE = 1_000
MAX_CASH_ASSETS = 1_000_000_000
HOUSEHOLD_COSTS = [
    {
        "key": "rent",
        "label": "Rent",
        "short_label": "Housing",
        "description": "Annual rent entered by the household.",
    },
    {
        "key": "childcare",
        "label": "Childcare fees",
        "short_label": "Childcare",
        "description": "Annual fees before the Childcare Subsidy.",
    },
]

# Positive amounts on the wire. Only deductions have a negative effect on net.
BENEFITS = {
    "jobseeker_support": (
        "Jobseeker Support",
        "Weekly support for someone granted this benefit, reduced as income rises.",
    ),
    "sole_parent_support": (
        "Sole Parent Support",
        "Weekly support for a sole parent, reduced as income rises.",
    ),
    "winter_energy_payment": (
        "Winter Energy Payment",
        "A tax-free payment towards winter energy costs for people on qualifying benefits.",
    ),
    "accommodation_supplement": (
        "Accommodation Supplement",
        "Help with housing costs based on area, rent, income and cash assets.",
    ),
    "family_tax_credit": (
        "Family Tax Credit",
        "A payment for dependent children that reduces as family income rises.",
    ),
    "in_work_tax_credit": (
        "In-Work Tax Credit",
        "A payment for working families with children who are off a main benefit.",
    ),
    "minimum_family_tax_credit": (
        "Minimum Family Tax Credit",
        "Tops up income for families off a main benefit who meet a weekly work hours test.",
    ),
    "best_start": (
        "Best Start",
        "Help with the cost of caring for children up to their third birthday.",
    ),
    "childcare_subsidy": (
        "Childcare Subsidy",
        "Help with childcare fees for children under 5, paid to the childcare service. The rate steps down as family income rises.",
    ),
    "familyboost_tax_credit": (
        "FamilyBoost",
        "Refunds part of eligible early childhood education fees after subsidies.",
    ),
}
DEDUCTIONS = {
    "income_tax": (
        "Income tax",
        "Tax left after the independent earner tax credit and the tax MSD pays on benefits.",
    ),
    "acc_earners_levy": (
        "ACC earners’ levy",
        "A separate charge on earnings for accident cover.",
    ),
}
PROGRAMS = [
    {
        "key": key,
        "label": label,
        "description": description,
        "deduction": key in DEDUCTIONS,
    }
    for key, (label, description) in (BENEFITS | DEDUCTIONS).items()
]
