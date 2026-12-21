import { nzProgramLabels } from './nzProgramLabels.js'
import { filterMaterialCliffDrivers } from './cliffReport.js'
import { formatNzd } from './nzCurrency.js'
import {
  MTR_OTHER_KEY,
  appendMtrSeries,
  hasMaterialMtrValues,
  mtrKeyFor,
} from './mtrSeries.js'

const num = (value) => Number(value) || 0

export const fmtNzd = (value) => formatNzd(value, 0)

export const fmtMtr = (value) => {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—'
  }
  return `${(Number(value) * 100).toLocaleString('en-NZ', { maximumFractionDigits: 0 })}%`
}

export const fmtMtrSigned = (value) => (
  `${num(value) < 0 ? '−' : '+'}${fmtMtr(Math.abs(num(value)))}`
)

export const valueKey = (component) => `val_${component.key}`
export const contributionKey = (component) => mtrKeyFor(valueKey(component))
export { MTR_OTHER_KEY }

const costComponent = (key, label, stroke, fill) => ({
  key: `cost_${key}`,
  label,
  stroke,
  fill,
  group: 'cost',
  hideStroke: true,
  getValue: (point) => -num(point?.household_costs?.[key]),
})

const HOUSEHOLD_COST_COLORS = [
  { stroke: '#9F1239', fill: '#FBCFE8' },
  { stroke: '#BE185D', fill: '#F9A8D4' },
  { stroke: '#831843', fill: '#FDA4AF' },
]

export function buildNzComponents(metadata) {
  const programs = nzProgramLabels(metadata).map(({ key, label, stroke, fill, credit, deduction }) => ({
    key,
    label,
    stroke,
    fill,
    credit,
    group: deduction ? 'tax' : 'support',
    hideStroke: deduction,
    getValue: (point) => (deduction ? -1 : 1) * num(point?.[key]),
  }))
  const costs = (metadata?.household_costs || []).map(({ key, label }, index) => {
    const { stroke, fill } = HOUSEHOLD_COST_COLORS[index % HOUSEHOLD_COST_COLORS.length]
    return costComponent(key, label, stroke, fill)
  })
  return [
    ...programs.filter((component) => component.group === 'support'),
    ...costs,
    ...programs.filter((component) => component.group === 'tax'),
  ]
}

export const COMPARISON = {
  key: 'withoutBenefit',
  label: "If they weren't getting the benefit",
  stroke: '#319795',
  strokeWidth: 1.5,
}

export const EARNINGS_AREA = {
  key: 'earnings',
  label: 'Wages and salaries',
  stroke: '#6B7B93',
  fill: '#D8E1EC',
}

export const NET_LINE = {
  key: 'net',
  label: 'Net income',
  stroke: '#111827',
  strokeWidth: 2.8,
}

export const MTR_LINE = {
  key: 'marginal_tax_rate',
  label: 'Marginal tax rate',
  stroke: '#111827',
  strokeWidth: 2.8,
}

export const MTR_OTHER_AREA = {
  key: MTR_OTHER_KEY,
  label: 'Other changes',
  stroke: '#64748B',
  fill: '#CBD5E1',
  hideStroke: true,
}

export const MEASURE_OPTIONS = [
  { key: 'income', label: 'Net income' },
  { key: 'mtr', label: 'Marginal tax rate' },
]

export const COMPOSITION_OPTIONS = [
  { key: 'total', label: 'Total' },
  { key: 'by_program', label: 'By program' },
]

export const VIEW_COPY = {
  'income:total': {
    title: 'Net income over wages and salaries',
    description: 'Track how annual net income changes as wages and salaries rise, with earnings dead zones shaded and cliff markers anchored to the last sampled income before a drop.',
  },
  'income:by_program': {
    title: 'Program detail over wages and salaries',
    description: 'Turn programs on and off to see wages and salaries and supports above zero, household costs and taxes below zero, and the black line showing final annual net income.',
  },
  'mtr:total': {
    title: 'Marginal tax rate over wages and salaries',
    description: 'The marginal tax rate is the share of each additional NZ$1 of wages lost to taxes and benefit phase-outs. The chart caps at 100% — cliffs push past it, so hover to see exact rates.',
  },
  'mtr:by_program': {
    title: 'Marginal tax rate by program',
    description: 'Stacked bands show how much each tax and phase-out adds to the marginal tax rate; bands below zero, like credit phase-ins, reduce it. The black line is the combined rate, capped at 100% on the chart.',
  },
}

export const MTR_CAP = 1
export const MTR_FLOOR = -1
export const MTR_TICK_STEP = 0.25

export function buildNzChartPoints(rawPoints, components) {
  if (!rawPoints?.length) {
    return []
  }

  const base = rawPoints.map((point) => {
    const out = {
      ...point,
      earnings: num(point.earned_income),
      net: num(point.net_resources),
      withoutBenefit: point.without_benefit?.net_resources,
      net_change_display: num(point.net_change_annual),
    }
    components.forEach((component) => {
      out[valueKey(component)] = component.getValue(point)
    })
    return out
  })

  const withMtr = appendMtrSeries(base, components.map(valueKey), {
    earnedKey: 'earnings',
    netKey: 'net',
  })

  return withMtr.map((point, index) => {
    const next = withMtr[index + 1]
    if (!next?.is_cliff) {
      return point
    }

    return {
      ...point,
      has_upcoming_cliff: true,
      upcoming_cliff_drop_annual: num(next.cliff_drop_annual),
      upcoming_cliff_income: num(next.earnings),
      upcoming_cliff_drivers: filterMaterialCliffDrivers(next.cliff_drivers || []),
    }
  })
}

export function materialLevelComponents(points, components) {
  return components.filter((component) => (
    points.some((point) => Math.abs(num(point?.[valueKey(component)])) > 0)
  ))
}

export function materialMtrComponents(points, components) {
  return components.filter((component) => (
    hasMaterialMtrValues(points, contributionKey(component))
  ))
}

export function hasMaterialMtrResidual(points) {
  return hasMaterialMtrValues(points, MTR_OTHER_KEY, 0.005)
}

export function summarizeNzLevels(point, components) {
  const summary = { benefits: 0, credits: 0, costs: 0, incomeTax: 0, levy: 0 }
  components.forEach((component) => {
    const value = num(point?.[valueKey(component)])
    if (component.group === 'support') {
      summary[component.credit ? 'credits' : 'benefits'] += value
    } else if (component.group === 'cost') {
      summary.costs -= value
    } else if (component.key === 'income_tax') {
      summary.incomeTax -= value
    } else if (component.key === 'acc_earners_levy') {
      summary.levy -= value
    }
  })
  return summary
}

function chooseNiceStep(rawStep) {
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)))
  const normalized = rawStep / magnitude

  if (normalized <= 1) return 1 * magnitude
  if (normalized <= 2) return 2 * magnitude
  if (normalized <= 2.5) return 2.5 * magnitude
  if (normalized <= 5) return 5 * magnitude
  return 10 * magnitude
}

export function signedNiceTicks(minValue, maxValue, targetCount = 10) {
  const min = Math.min(0, minValue)
  const max = Math.max(0, maxValue)
  const span = max - min

  if (span <= 0) {
    return [0]
  }

  const step = chooseNiceStep(span / targetCount)
  const niceMin = Math.floor(min / step) * step
  const niceMax = Math.ceil(max / step) * step
  const ticks = []

  for (let value = niceMin; value <= niceMax + (step / 2); value += step) {
    ticks.push(Math.round(value * 1e10) / 1e10)
  }

  return ticks
}

export function mtrAxisFor(points, visibleContributionKeys) {
  let minValue = 0

  points.forEach((point) => {
    const total = Number(point?.marginal_tax_rate)
    if (Number.isFinite(total)) {
      minValue = Math.min(minValue, total)
    }
    const negativeStack = visibleContributionKeys.reduce(
      (sum, key) => sum + Math.min(0, num(point?.[key])),
      0,
    )
    minValue = Math.min(minValue, negativeStack)
  })

  const floor = Math.max(MTR_FLOOR, Math.floor(minValue / MTR_TICK_STEP) * MTR_TICK_STEP)
  const ticks = []
  for (let value = floor; value <= MTR_CAP + MTR_TICK_STEP / 2; value += MTR_TICK_STEP) {
    ticks.push(Math.round(value * 100) / 100)
  }

  return { ticks, domain: [floor, MTR_CAP] }
}
