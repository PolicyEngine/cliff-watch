import { DEFAULT_RETRY_DELAYS_MS } from '../dataLookup.js'
import { NZ_METADATA, hydrateNzPoint, recomputeNzDeltas } from './nzProfiles.js'
import { cliffRefinementStep, refineCliffZones } from './seriesRefine.js'

const UNAVAILABLE = 'The New Zealand calculator did not respond. Please try again.'
const INVALID_SERIES = 'The New Zealand calculator returned an incomplete chart. Please try again.'
const RETRYABLE_STATUSES = [500, 502, 503]
const FALLBACK_STEP = 2500
// The service's limits on pay points, and on pay points times children in paid care.
const MAX_POINTS = 2001
const MAX_CARE_POINTS = 2500
const mostPoints = hours => Math.min(MAX_POINTS, Math.floor(MAX_CARE_POINTS / (hours.filter(Boolean).length || 1)))
// Answers usually take a second or two. A cold start takes a few more.
const REQUEST_TIMEOUT_MS = 30_000

const cents = value => Math.round(value * 100) / 100
const sleep = ms => new Promise(resolve => { setTimeout(resolve, ms) })
const failure = (message, tooSlow) => Object.assign(new Error(message), { tooSlow })

// Gives up on a request that never finishes, even if the browser won't cancel it.
async function withDeadline(signal, run) {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  signal?.addEventListener('abort', cancel, { once: true })
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error(UNAVAILABLE), { timedOut: true }))
      cancel()
    }, REQUEST_TIMEOUT_MS)
  })
  try {
    return await Promise.race([run(controller.signal), deadline])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

// Retries the same server errors as the US page. A timeout would only time out
// again, so the caller asks for fewer points instead. The browser can report a
// timeout as a lost connection, so that gets one retry before fewer points.
async function postSeries(baseUrl, body, signal) {
  for (let attempt = 0; ; attempt += 1) {
    let response
    let text
    try {
      [response, text] = await withDeadline(signal, async signal => {
        const answer = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/series`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal,
        })
        return [answer, await answer.text()]
      })
    } catch (error) {
      signal?.throwIfAborted()
      if (attempt || error.timedOut) throw failure(UNAVAILABLE, true)
      await sleep(DEFAULT_RETRY_DELAYS_MS[attempt])
      signal?.throwIfAborted()
      continue
    }
    signal?.throwIfAborted()

    if (!RETRYABLE_STATUSES.includes(response.status) || attempt >= DEFAULT_RETRY_DELAYS_MS.length) {
      let series
      try {
        series = JSON.parse(text)
      } catch {
        throw failure(UNAVAILABLE, response.status === 504)
      }
      if (response.ok) return series
      const sentence = typeof series?.error === 'string' && series.error.trim()
      throw failure(sentence || UNAVAILABLE, response.status === 504)
    }
    await sleep(DEFAULT_RETRY_DELAYS_MS[attempt])
    signal?.throwIfAborted()
  }
}

async function requestSeries(baseUrl, body, signal) {
  const series = await postSeries(baseUrl, body, signal)
  if (!Array.isArray(series?.data) || series.data.length < 2
    || !Number.isInteger(series.step_annual) || series.step_annual <= 0) {
    throw new Error(INVALID_SERIES)
  }

  // The service has already selected the better benefit scenario. Its balance is
  // before rent and childcare fees, and its wages are Adult 1's. The chart shows
  // income after both costs against household pay, like the samples.
  const data = series.data.map((point, index) => {
    const partner = point?.partner_wages ?? body.household.partner_wages
    const { rent, childcare } = point?.household_costs ?? {}
    if (!Number.isFinite(point?.earned_income) || !Number.isFinite(point.net_resources)
      || !Number.isFinite(rent) || !Number.isFinite(childcare)
      || !Number.isFinite(partner) || (index && point.earned_income <= series.data[index - 1].earned_income)) {
      throw new Error(INVALID_SERIES)
    }
    return hydrateNzPoint({
      ...point,
      earned_income: cents(point.earned_income + partner),
      net_resources: cents(point.net_resources - rent - childcare),
    })
  })

  return { data, step_annual: series.step_annual }
}

// Large families with a very high chart maximum have to start with wider steps.
export function needsWiderStep({ maxPay, childcare_hours: hours }) {
  return Math.ceil(maxPay / NZ_METADATA.step) + 1 > mostPoints(hours)
}

export async function calculateNzSeries(baseUrl, inputs, { signal, onCoarse } = {}) {
  const { maxPay, ...household } = inputs
  // The page shows weekly rent in cents, so send that and not the longer number
  // that a monthly rent converts to.
  household.weekly_rent = cents(household.weekly_rent)
  const request = ({ minEarnedIncome, maxEarnedIncome = maxPay, step = NZ_METADATA.step } = {}) =>
    requestSeries(baseUrl, {
      household,
      min_earned_income: minEarnedIncome,
      max_earned_income: maxEarnedIncome,
      step,
    }, signal)

  // Cliffs close together share one window, which can be too long for one request.
  const refineWindow = async ({ minEarnedIncome, maxEarnedIncome, step }) => {
    const span = (mostPoints(household.childcare_hours) - 1) * step
    const parts = []
    for (let start = minEarnedIncome; start < maxEarnedIncome; start += span) {
      parts.push(request({
        minEarnedIncome: start, maxEarnedIncome: Math.min(start + span, maxEarnedIncome), step,
      }))
    }
    return { data: (await Promise.all(parts)).flatMap(part => part.data) }
  }

  let initial
  try {
    initial = await request(needsWiderStep(inputs) ? { step: FALLBACK_STEP } : {})
  } catch (error) {
    if (!error.tooSlow || needsWiderStep(inputs)) throw error
    initial = await request({ step: FALLBACK_STEP })
  }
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
    calculateSeriesFn: (_inputs, _metadata, options) => refineWindow(options),
    recomputeDeltasFn: recomputeNzDeltas,
    isCancelled: () => signal?.aborted,
    onRefinementError: (error) => { refinementError ??= error.message },
  })
  signal?.throwIfAborted()
  return refinementError ? { ...refined, refinement_error: refinementError } : refined
}
