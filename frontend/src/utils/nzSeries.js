import { NZ_METADATA, hydrateNzPoint, recomputeNzDeltas } from './nzProfiles.js'
import { cliffRefinementStep, refineCliffZones } from './seriesRefine.js'

const UNAVAILABLE = 'The New Zealand calculator did not respond. Please try again.'
const INVALID_SERIES = 'The New Zealand calculator returned an incomplete chart. Please try again.'

async function requestSeries(baseUrl, body, signal) {
  let response
  let series
  try {
    response = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/series`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    series = await response.json()
  } catch {
    signal?.throwIfAborted()
    throw new Error(UNAVAILABLE)
  }
  signal?.throwIfAborted()
  if (!response.ok) {
    const sentence = typeof series?.error === 'string' && series.error.trim()
    throw new Error(sentence || UNAVAILABLE)
  }
  if (!Array.isArray(series?.data) || series.data.length < 2
    || !Number.isInteger(series.step_annual) || series.step_annual <= 0) {
    throw new Error(INVALID_SERIES)
  }

  // The service has already selected the better benefit scenario and deducted
  // rent and childcare. Only the wage axis needs converting to household pay.
  const data = series.data.map((point, index) => {
    const partner = point?.partner_wages ?? body.household.partner_wages
    if (!Number.isFinite(point?.earned_income) || !Number.isFinite(point.net_resources)
      || !Number.isFinite(partner) || (index && point.earned_income <= series.data[index - 1].earned_income)) {
      throw new Error(INVALID_SERIES)
    }
    return hydrateNzPoint({
      ...point,
      earned_income: Math.round((point.earned_income + partner) * 100) / 100,
    })
  })

  return { data, step_annual: series.step_annual }
}

export async function calculateNzSeries(baseUrl, inputs, { signal, onCoarse } = {}) {
  const { maxPay, ...household } = inputs
  const request = ({ minEarnedIncome, maxEarnedIncome = maxPay, step = NZ_METADATA.step } = {}) =>
    requestSeries(baseUrl, {
      household,
      min_earned_income: minEarnedIncome,
      max_earned_income: maxEarnedIncome,
      step,
    }, signal)

  const initial = await request()
  signal?.throwIfAborted()
  const coarseSeries = {
    data: recomputeNzDeltas(initial.data),
    step_annual: initial.step_annual,
    max_earned_income: initial.data.at(-1).earned_income,
    point_count: initial.data.length,
    refined_zone_count: 0,
    refined_step_annual: null,
  }
  onCoarse?.(coarseSeries)

  let refinementError
  const refined = await refineCliffZones({
    coarseSeries,
    refineStep: cliffRefinementStep(coarseSeries.step_annual),
    calculateSeriesFn: (_inputs, _metadata, options) => request(options),
    recomputeDeltasFn: recomputeNzDeltas,
    isCancelled: () => signal?.aborted,
    onRefinementError: (error) => { refinementError ??= error.message },
  })
  signal?.throwIfAborted()
  return refinementError ? { ...refined, refinement_error: refinementError } : refined
}
