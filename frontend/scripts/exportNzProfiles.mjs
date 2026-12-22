#!/usr/bin/env node
/**
 * Export 9 canonical precomputed New Zealand household profiles from the
 * calculator’s checkpoint fixture into a compact, deterministic static JSON
 * (`frontend/src/data/nzProfiles.json`) for the zero-API `/cliffwatch/nz` preview.
 *
 * Usage:
 *   node frontend/scripts/exportNzProfiles.mjs [path/to/checkpoint.json.gz]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const defaultInput = '/Users/maxghenis/reviews/nz-hub/jobs/cliffwatch-nz-1215/app-childcare/tests/checkpoint.json.gz'
const outputPath = path.resolve(scriptDir, '../src/data/nzProfiles.json')

const round = (value) => Math.round((Number(value) || 0) * 100) / 100

const NZ_METADATA = {
  year: 2027,
  tax_year_label: 'TY2026–27 (1 April 2026 – 31 March 2027)',
  rules_as_of: '7 December 2026',
  model_commit: '121464bc',
  rulespec_commit: '7ec7e7c85572564649d4687dd6e8df6f09af5474',
  step: 500,
  household_costs: [
    {
      key: 'rent',
      label: 'Rent',
      short_label: 'Housing',
      description: 'Annual rent entered by the household.',
    },
    {
      key: 'childcare',
      label: 'Childcare fees',
      short_label: 'Childcare',
      description: 'Annual fees before the Childcare Subsidy.',
    },
  ],
  programs: [
    {
      key: 'jobseeker_support',
      label: 'Jobseeker Support',
      description: 'Weekly support for someone granted this benefit, reduced as income rises.',
      deduction: false,
    },
    {
      key: 'sole_parent_support',
      label: 'Sole Parent Support',
      description: 'Weekly support for a sole parent, reduced as income rises.',
      deduction: false,
    },
    {
      key: 'winter_energy_payment',
      label: 'Winter Energy Payment',
      description: 'A tax-free payment towards winter energy costs for people on qualifying benefits.',
      deduction: false,
    },
    {
      key: 'accommodation_supplement',
      label: 'Accommodation Supplement',
      description: 'Help with housing costs based on area, rent, income and cash assets.',
      deduction: false,
    },
    {
      key: 'family_tax_credit',
      label: 'Family Tax Credit',
      description: 'A payment for dependent children that reduces as family income rises.',
      deduction: false,
    },
    {
      key: 'in_work_tax_credit',
      label: 'In-Work Tax Credit',
      description: 'A payment for working families with children who are off a main benefit.',
      deduction: false,
    },
    {
      key: 'minimum_family_tax_credit',
      label: 'Minimum Family Tax Credit',
      description: 'Tops up income for families off a main benefit who meet a weekly work hours test.',
      deduction: false,
    },
    {
      key: 'best_start',
      label: 'Best Start',
      description: 'Help with the cost of caring for children up to their third birthday.',
      deduction: false,
    },
    {
      key: 'childcare_subsidy',
      label: 'Childcare Subsidy',
      description: 'Help with childcare fees for children under 5, paid to the childcare service. The rate steps down as family income rises.',
      deduction: false,
    },
    {
      key: 'familyboost_tax_credit',
      label: 'FamilyBoost',
      description: 'Refunds part of eligible early childhood education fees after subsidies.',
      deduction: false,
    },
    {
      key: 'income_tax',
      label: 'Income tax',
      description: 'Tax left after the independent earner tax credit and the tax MSD pays on benefits.',
      deduction: true,
    },
    {
      key: 'acc_earners_levy',
      label: 'ACC earners’ levy',
      description: 'A separate charge on earnings for accident cover.',
      deduction: true,
    },
  ],
}

const AREA_LABELS = {
  1: 'Area 1 (Auckland / high-cost)',
  2: 'Area 2 (Wellington, Christchurch & major urban)',
  3: 'Area 3 (Regional centres)',
  4: 'Area 4 (Rural & smaller towns)',
}

const BENEFIT_LABELS = {
  none: 'No main benefit',
  sole_parent_support: 'Sole Parent Support',
  jobseeker_support: 'Jobseeker Support',
}

const PROFILE_SPECS = [
  {
    id: 'example',
    title: 'Sole parent, 1 preschooler',
    subtitle: 'Sole parent, 1 preschooler (age 2), Auckland rent & 30h/wk childcare',
    tag: '3 Childcare Subsidy cliffs',
  },
  {
    id: 'two',
    title: 'Sole parent, 2 children',
    subtitle: 'Sole parent, 2 children (ages 2 & 7), Auckland rent & 20.5h/wk childcare',
    tag: '1 Childcare Subsidy cliff',
  },
  {
    id: 'three',
    title: 'Sole parent, 3 children',
    subtitle: 'Sole parent, 3 children (ages 1, 4 & 9), Area 2 rent & 27h/wk childcare',
    tag: '1 Childcare Subsidy cliff',
  },
  {
    id: 'partners',
    title: 'Couple, 1 preschooler',
    subtitle: 'Couple (partner earns NZ$20k/yr, 14h/wk), 1 preschooler (age 2), 25h/wk childcare',
    tag: '4 Childcare Subsidy cliffs',
  },
  {
    id: 'baby',
    title: 'Couple, 1 infant',
    subtitle: 'Couple (partner earns NZ$80k/yr, 40h/wk), 1 infant (age 0), 45h/wk childcare (26 wks)',
    tag: '3 Childcare Subsidy cliffs',
  },
  {
    id: 'sibling',
    title: 'Sole parent, infant & preschooler',
    subtitle: 'Sole parent, 2 children (ages 0 & 3), Auckland rent & 30h/wk childcare',
    tag: '4 Childcare Subsidy cliffs',
  },
  {
    id: 'sole',
    title: 'Sole parent, no paid childcare',
    subtitle: 'Sole parent, 2 children (ages 2 & 7), Auckland rent, Sole Parent Support',
    tag: 'No reportable cliffs',
  },
  {
    id: 'single',
    title: 'Single adult, no children',
    subtitle: 'Single adult (age 30), Area 2 rent, Jobseeker Support',
    tag: 'No reportable cliffs',
  },
  {
    id: 'couple',
    title: 'Couple, 2 children, no childcare',
    subtitle: 'Couple, 2 children (ages 2 & 7), Auckland rent, no main benefit or childcare fees',
    tag: 'No reportable cliffs',
  },
]

const COLUMNS = [
  'earned_income',
  'net_resources',
  'on_benefit',
  'income_tax',
  'acc_earners_levy',
  'jobseeker_support',
  'sole_parent_support',
  'winter_energy_payment',
  'accommodation_supplement',
  'family_tax_credit',
  'in_work_tax_credit',
  'minimum_family_tax_credit',
  'best_start',
  'childcare_subsidy',
  'familyboost_tax_credit',
]

function computeCosts(household) {
  const rent = round((household.weekly_rent || 0) * 52)
  const childcare = round(
    (household.childcare_hours || []).reduce(
      (sum, hours, index) => sum + hours * (household.childcare_hourly_fee || 0) * (household.child_ages[index] ? 52 : 26),
      0,
    ),
  )
  return { rent, childcare }
}

export function selectActivePoint(point, compare, context = '') {
  const prefix = context ? `${context}: ` : ''
  const primaryNet = point?.net_resources
  if (typeof primaryNet !== 'number' || !Number.isFinite(primaryNet)) {
    throw new Error(`${prefix}Invalid primary net_resources (${String(primaryNet)})`)
  }
  if (!compare || point?.without_benefit == null) {
    return { active: point, useWithoutBenefit: false }
  }
  const withoutNet = point.without_benefit.net_resources
  if (typeof withoutNet !== 'number' || !Number.isFinite(withoutNet)) {
    throw new Error(`${prefix}Invalid without_benefit.net_resources (${String(withoutNet)})`)
  }
  const useWithoutBenefit = withoutNet > primaryNet
  return {
    active: useWithoutBenefit ? point.without_benefit : point,
    useWithoutBenefit,
  }
}

function exportProfiles(inputPath = defaultInput) {
  const rawCases = JSON.parse(gunzipSync(readFileSync(inputPath)))
  const profiles = PROFILE_SPECS.map((spec) => {
    const entry = rawCases[spec.id]
    if (!entry) {
      throw new Error(`Missing NZ checkpoint case "${spec.id}" in ${inputPath}`)
    }
    const { household, series, extra = [] } = entry
    const costs = computeCosts(household)
    const totalCosts = round(costs.rent + costs.childcare)
    const compare = household.benefit && household.benefit !== 'none'

    // Merge coarse series + refined cliff-zone extra points, sorted and deduped by total household wages.
    const mergedByWage = new Map()
    for (const point of [...series.data, ...extra]) {
      const householdWages = round(point.earned_income + (point.partner_wages || 0))
      if (!mergedByWage.has(householdWages)) {
        mergedByWage.set(householdWages, { point, householdWages })
      }
    }
    const sorted = [...mergedByWage.values()].sort((a, b) => a.householdWages - b.householdWages)

    const rows = sorted.map(({ point, householdWages }) => {
      // Assume households come off a main benefit (SPS / JS) as soon as coming off
      // unlocks working-family credits (IWTC / MFTC) or other entitlements that
      // yield higher net income (matching NZ Treasury's IncomeExplorer).
      const { active, useWithoutBenefit } = selectActivePoint(
        point,
        compare,
        `${spec.id}@${householdWages}`,
      )
      const netAfterCosts = round(active.net_resources - totalCosts)
      const onBenefit = useWithoutBenefit ? 0 : (point.on_benefit ? 1 : 0)
      return [
        householdWages,
        netAfterCosts,
        onBenefit,
        round(active.income_tax),
        round(active.acc_earners_levy),
        round(active.jobseeker_support),
        round(active.sole_parent_support),
        round(active.winter_energy_payment),
        round(active.accommodation_supplement),
        round(active.family_tax_credit),
        round(active.in_work_tax_credit),
        round(active.minimum_family_tax_credit),
        round(active.best_start),
        round(active.childcare_subsidy),
        round(active.familyboost_tax_credit),
      ]
    })

    const childcareHoursTotal = round((household.childcare_hours || []).reduce((sum, h) => sum + h, 0))
    const refinedZoneCount = extra.length ? Math.round(extra.length / 11) : 0

    return {
      id: spec.id,
      title: spec.title,
      subtitle: spec.subtitle,
      tag: spec.tag,
      household: {
        adult_ages: household.adult_ages,
        child_ages: household.child_ages,
        hourly_wage: household.hourly_wage,
        weekly_rent: household.weekly_rent,
        area: household.area,
        cash_assets: household.cash_assets,
        benefit: household.benefit,
        partner_wages: household.partner_wages || 0,
        partner_hours: household.partner_hours || 0,
        childcare_hours: household.childcare_hours || [],
        childcare_hourly_fee: household.childcare_hourly_fee || 0,
      },
      summary: {
        area: household.area,
        area_label: AREA_LABELS[household.area] || `Area ${household.area}`,
        adults: household.adult_ages.length,
        children: household.child_ages.length,
        child_ages: household.child_ages,
        weekly_rent: household.weekly_rent,
        childcare_hours_total: childcareHoursTotal,
        childcare_hourly_fee: household.childcare_hourly_fee || 0,
        partner_wages: household.partner_wages || 0,
        partner_hours: household.partner_hours || 0,
        benefit: household.benefit,
        benefit_label: BENEFIT_LABELS[household.benefit] || household.benefit,
      },
      household_costs: costs,
      step_annual: series.step_annual,
      refined_step_annual: refinedZoneCount > 0 ? 100 : null,
      refined_zone_count: refinedZoneCount,
      max_earned_income: sorted.at(-1)?.householdWages ?? 0,
      rows,
    }
  })

  const payload = {
    metadata: NZ_METADATA,
    columns: COLUMNS,
    profiles,
  }

  mkdirSync(path.dirname(outputPath), { recursive: true })
  const json = JSON.stringify(payload)
  writeFileSync(outputPath, `${json}\n`, 'utf8')

  const byteLength = Buffer.byteLength(json, 'utf8')
  const totalRows = profiles.reduce((sum, p) => sum + p.rows.length, 0)
  console.log(`Exported ${profiles.length} NZ profiles (${totalRows} points) to ${outputPath} (${(byteLength / 1024).toFixed(1)} KB)`)
  if (byteLength >= 350 * 1024) {
    throw new Error(`Exported nzProfiles.json exceeds 350 KB budget: ${byteLength} bytes`)
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isDirectRun) {
  exportProfiles(process.argv[2] || defaultInput)
}
