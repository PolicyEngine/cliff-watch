import nzData from '../data/nzProfiles.json'
import { isNzHouseholdHash } from './nzHousehold.js'

const round = (value) => Math.round((Number(value) || 0) * 100) / 100

export const NZ_METADATA = nzData.metadata
export const NZ_COLUMNS = nzData.columns
export const NZ_PROFILES = nzData.profiles
export const DEFAULT_NZ_PROFILE_ID = 'example'

export const AGE_FIVE_NOTE = 'A child aged 5 on 31 March 2027 gets no Childcare Subsidy or FamilyBoost here, although with our 1 October birth date they would have been under 5 until 30 September 2026.'

const SUPPORT_PROGRAMS = NZ_METADATA.programs.filter((program) => !program.deduction)
const DEDUCTION_PROGRAMS = NZ_METADATA.programs.filter((program) => program.deduction)
const PROFILE_BY_ID = new Map(NZ_PROFILES.map((profile) => [profile.id, profile]))

const hydratedCache = new Map()

function buildNzCliffDrivers(prev, point, programs) {
  const drivers = []
  programs.forEach((program) => {
    const change = round((Number(point?.[program.key]) || 0) - (Number(prev?.[program.key]) || 0))
    if (change < 0) {
      drivers.push({
        key: program.key,
        label: program.label,
        kind: 'benefit_loss',
        resource_effect_annual: change,
        resource_effect_monthly: round(change / 12),
      })
    }
  })
  const taxChange = round((Number(point?.taxes) || 0) - (Number(prev?.taxes) || 0))
  if (taxChange > 0) {
    drivers.push({
      key: 'taxes',
      label: 'Higher taxes',
      kind: 'tax_increase',
      resource_effect_annual: round(-taxChange),
      resource_effect_monthly: round(-taxChange / 12),
    })
  }
  return drivers.sort((a, b) => a.resource_effect_annual - b.resource_effect_annual)
}

// Net income can be under $1 a year out, so a smaller fall than this may not be real.
export const MIN_NZ_FALL = 2

export function recomputeNzDeltas(sortedData) {
  return sortedData.map((point, index) => {
    if (index === 0) {
      return {
        ...point,
        net_change_annual: 0,
        cliff_drop_annual: 0,
        is_cliff: false,
        cliff_drivers: [],
        has_previous_point: false,
      }
    }

    const prev = sortedData[index - 1]
    const netChange = round(point.net_resources - prev.net_resources)
    const stepAnnual = round(point.earned_income - prev.earned_income)
    const isCliff = netChange <= -MIN_NZ_FALL
    const cliffDrop = isCliff ? -netChange : 0

    return {
      ...point,
      net_change_annual: netChange,
      step_annual: stepAnnual,
      cliff_drop_annual: cliffDrop,
      is_cliff: isCliff,
      cliff_drivers: isCliff ? buildNzCliffDrivers(prev, point, SUPPORT_PROGRAMS) : [],
      has_previous_point: true,
    }
  })
}

export function getNzProfile(profileId) {
  if (typeof profileId === 'string' && PROFILE_BY_ID.has(profileId)) {
    return PROFILE_BY_ID.get(profileId)
  }
  return PROFILE_BY_ID.get(DEFAULT_NZ_PROFILE_ID) || NZ_PROFILES[0]
}

export function hydrateNzPoint(point) {
  const total = (programs) => round(programs.reduce((sum, { key }) => sum + (point[key] || 0), 0))
  return {
    ...point,
    on_benefit: Boolean(point.on_benefit),
    core_support: total(SUPPORT_PROGRAMS),
    taxes: total(DEDUCTION_PROGRAMS),
  }
}

export function hydrateNzProfileSeries(profileOrId) {
  const profile = typeof profileOrId === 'string' ? getNzProfile(profileOrId) : profileOrId
  if (!profile) return null
  if (hydratedCache.has(profile.id)) {
    return hydratedCache.get(profile.id)
  }

  const points = profile.rows.map((row) => {
    const record = {}
    NZ_COLUMNS.forEach((column, idx) => {
      record[column] = row[idx]
    })
    return hydrateNzPoint({ ...record, household_costs: profile.household_costs })
  })

  const data = recomputeNzDeltas(points)
  const hydrated = {
    step_annual: profile.step_annual,
    refined_step_annual: profile.refined_step_annual,
    refined_zone_count: profile.refined_zone_count,
    max_earned_income: profile.max_earned_income,
    point_count: data.length,
    data,
  }
  hydratedCache.set(profile.id, hydrated)
  return hydrated
}

/**
 * The run of consecutive pay steps, none of them a reported cliff, over which net income falls the most.
 * Each step's fall is small, but together they can cost more than a cliff.
 */
export function largestGradualFall(points = [], cliffs = []) {
  const reported = new Set(cliffs.map((cliff) => cliff.endIncomeAnnual))
  let run = null
  let largest = null
  for (let i = 1; i < points.length; i += 1) {
    const drop = points[i - 1].net_resources - points[i].net_resources
    if (drop <= 0 || reported.has(points[i].earned_income)) {
      run = null
    } else {
      run = run || { startIncomeAnnual: points[i - 1].earned_income, dropAnnual: 0, steps: 0 }
      run.endIncomeAnnual = points[i].earned_income
      run.dropAnnual += drop
      run.steps += 1
      if (!largest || run.dropAnnual > largest.dropAnnual) largest = { ...run }
    }
  }
  return largest
}

export function readNzProfileIdFromSearch(search = '') {
  const params = new URLSearchParams(search || '')
  const raw = params.get('profile')
  if (raw && PROFILE_BY_ID.has(raw)) {
    return raw
  }
  return DEFAULT_NZ_PROFILE_ID
}

export function buildNzShareUrl(profileId) {
  const resolvedId = PROFILE_BY_ID.has(profileId) ? profileId : DEFAULT_NZ_PROFILE_ID
  if (typeof window === 'undefined') {
    return `https://policyengine.org/cliffwatch/nz/?profile=${encodeURIComponent(resolvedId)}`
  }
  const url = new URL(window.location.href)
  url.searchParams.set('profile', resolvedId)
  if (isNzHouseholdHash(url.hash)) url.hash = ''
  return url.toString()
}

export function syncNzUrlToProfile(profileId) {
  if (typeof window === 'undefined' || !window.history?.replaceState) return
  const url = buildNzShareUrl(profileId)
  if (url !== window.location.href) window.history.replaceState(null, '', url)
}
