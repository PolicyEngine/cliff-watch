import { afterEach, expect, test, vi } from 'vitest'
import { inputsFromProfile } from './nzHousehold.js'
import { NZ_COLUMNS, getNzProfile, hydrateNzProfileSeries } from './nzProfiles.js'
import { calculateNzSeries, needsWiderStep } from './nzSeries.js'

const baseUrl = 'https://nz.example/calculator/'
const profile = getNzProfile('partners')
const inputs = inputsFromProfile(profile)

// Replay the partner profile in service coordinates. The service sends Adult 1's
// wages and balances before rent and childcare fees. The top level repeats the
// better of the two scenarios.
function profileResponse({ min_earned_income: min = 0, max_earned_income: max, step }) {
  const { partner_wages } = profile.household
  const { rent, childcare } = profile.household_costs
  const data = profile.rows.flatMap(row => {
    const earned_income = row[0] - partner_wages
    if (earned_income < min || earned_income > max || (earned_income - min) % step) return []
    const { on_benefit, ...chosen } = {
      ...Object.fromEntries(NZ_COLUMNS.map((column, i) => [column, row[i]])),
      earned_income,
      partner_wages,
      net_resources: Math.round((row[1] + rent + childcare) * 100) / 100,
      household_costs: { rent, childcare },
    }
    const other = { ...chosen, net_resources: chosen.net_resources - 100 }
    return [{
      ...chosen,
      receiving: on_benefit ? chosen : other,
      without_benefit: on_benefit ? other : chosen,
      on_benefit: Boolean(on_benefit),
    }]
  })
  return Response.json({ data, step_annual: step })
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const failed = (status, error = 'The calculator could not calculate this case.') =>
  Response.json({ error }, { status })
const replay = async (_url, options) => profileResponse(JSON.parse(options.body))
const stepsOf = fetch => fetch.mock.calls.map(([, options]) => JSON.parse(options.body).step)

// Runs the retry delays at once.
async function settle(promise) {
  promise.catch(() => {})
  await vi.runAllTimersAsync()
  return promise
}

test('reproduces the partner sample, including taxes, support and cliff drivers, from live windows', async () => {
  const requests = []
  const { signal } = new AbortController()
  const onCoarse = vi.fn()
  const fetch = vi.fn(async (_url, options) => {
    const request = JSON.parse(options.body)
    requests.push(request)
    return profileResponse(request)
  })
  vi.stubGlobal('fetch', fetch)

  const result = await calculateNzSeries(baseUrl, inputs, { signal, onCoarse })

  expect(fetch).toHaveBeenCalledTimes(5)
  for (const [url, options] of fetch.mock.calls) {
    expect(url).toBe('https://nz.example/calculator/api/series')
    expect(options.signal.aborted).toBe(false)
    expect(options.method).toBe('POST')
    expect(options.headers['Content-Type']).toBe('application/json')
  }
  expect(requests[0]).toEqual({
    household: { ...profile.household, partners: true },
    max_earned_income: 120000,
    step: 500,
  })
  expect(requests[1]).toEqual({
    household: requests[0].household,
    min_earned_income: 38250,
    max_earned_income: 39250,
    step: 100,
  })
  expect(onCoarse).toHaveBeenCalledWith(expect.objectContaining({
    point_count: 241, refined_zone_count: 0, max_earned_income: 140000,
  }))
  expect(result).toMatchObject(hydrateNzProfileSeries(profile))
})

test('a failed refinement keeps coarse points and the service error for that zone', async () => {
  const error = 'The childcare calculation timed out.'
  vi.stubGlobal('fetch', async (_url, options) => {
    const request = JSON.parse(options.body)
    return request.min_earned_income === 38250
      ? Response.json({ error }, { status: 504 })
      : profileResponse(request)
  })
  const result = await calculateNzSeries(baseUrl, inputs)
  expect(result).toMatchObject({
    refinement_error: error,
    refinement_failed_zone_count: 1,
    refined_zone_count: 3,
    refinement_zone_count: 4,
  })
  expect(result.data.find(point => point.earned_income === 59000).step_annual).toBe(500)
})

test.each([400, 422])('shows a %i sentence at once, with no retry', async status => {
  const message = 'The calculator could not calculate this case.'
  const fetch = vi.fn(async () => failed(status, message))
  vi.stubGlobal('fetch', fetch)
  await expect(calculateNzSeries(baseUrl, inputs)).rejects.toThrow(message)
  expect(fetch).toHaveBeenCalledOnce()
})

test.each([500, 502, 503])('recovers from a brief %i, including while refining, without a coarser step', async status => {
  vi.useFakeTimers()
  const failedOnce = new Set()
  const fetch = vi.fn(async (url, options) => {
    const { step } = JSON.parse(options.body)
    if (failedOnce.has(step)) return replay(url, options)
    failedOnce.add(step)
    return failed(status)
  })
  vi.stubGlobal('fetch', fetch)
  const result = await settle(calculateNzSeries(baseUrl, inputs))
  expect(result).toMatchObject(hydrateNzProfileSeries(profile))
  expect(stepsOf(fetch)).toEqual([500, 500, 100, 100, 100, 100, 100])
})

test('gives up on a server error after two retries and shows its sentence', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn(async () => failed(500, 'The NZ model could not calculate this case.'))
  vi.stubGlobal('fetch', fetch)
  await expect(settle(calculateNzSeries(baseUrl, inputs))).rejects.toThrow('The NZ model could not')
  expect(stepsOf(fetch)).toEqual([500, 500, 500])
})

// The sample only has points every NZ$500, so a coarser grid needs its own.
const cliffAt40100 = async (_url, options) => {
  const { min_earned_income: min = 0, max_earned_income: max, step } = JSON.parse(options.body)
  const data = []
  for (let earned_income = min; earned_income <= max; earned_income += step) {
    data.push({
      earned_income,
      partner_wages: 0,
      net_resources: 60000 + earned_income - (earned_income >= 40100 ? 5000 : 0),
      household_costs: profile.household_costs,
    })
  }
  return Response.json({ data, step_annual: step })
}

test.each([
  ['a timeout', async () => failed(504), [500]],
  ['a timeout page from the host', async () => new Response('<html>Timed out</html>', { status: 504 }), [500]],
  ['two lost connections', async () => { throw new TypeError('Failed to fetch') }, [500, 500]],
  ['two connections lost mid-answer', async () => new Response(new ReadableStream({
    start: controller => controller.error(new TypeError('network error')),
  })), [500, 500]],
])('after %s, asks once more with a wider step and still refines the cliffs', async (_name, fail, failedSteps) => {
  const fetch = vi.fn(cliffAt40100)
  failedSteps.forEach(() => fetch.mockImplementationOnce(fail))
  vi.stubGlobal('fetch', fetch)
  const result = await calculateNzSeries(baseUrl, inputs)
  expect(stepsOf(fetch)).toEqual([...failedSteps, 2500, 500])
  expect(result).toMatchObject({ step_annual: 2500, refined_zone_count: 1, refined_step_annual: 500 })
  const cliffs = result.data.filter(point => point.is_cliff)
  expect(cliffs).toHaveLength(1)
  expect(cliffs[0].earned_income - 40100).toBeGreaterThanOrEqual(0)
  expect(cliffs[0].earned_income - 40100).toBeLessThan(500)
  expect(result.refinement_error).toBeUndefined()
})

test.each([
  ['timeouts', async () => failed(504, 'The childcare calculation timed out.'), 'The childcare calculation timed out.', [500, 2500]],
  ['lost connections', async () => { throw new TypeError('Failed to fetch') }, 'did not respond', [500, 500, 2500, 2500]],
])('stops when a wider step meets %s too', async (_name, fail, message, steps) => {
  const fetch = vi.fn(fail)
  vi.stubGlobal('fetch', fetch)
  await expect(calculateNzSeries(baseUrl, inputs)).rejects.toThrow(message)
  expect(stepsOf(fetch)).toEqual(steps)
})

test('one lost connection keeps the usual step', async () => {
  const fetch = vi.fn(cliffAt40100).mockRejectedValueOnce(new TypeError('Failed to fetch'))
  vi.stubGlobal('fetch', fetch)
  const result = await calculateNzSeries(baseUrl, inputs)
  expect(stepsOf(fetch).slice(0, 2)).toEqual([500, 500])
  expect(result.step_annual).toBe(500)
})

const oneBadPoint = change => async (url, options) => {
  const series = await (await replay(url, options)).json()
  change(series.data[3])
  return Response.json(series)
}

test.each([
  ['HTML', async () => new Response('<html>Unavailable</html>')],
  ['no points', async () => Response.json({ data: [null, null], step_annual: 500 })],
  ['a point with no costs', oneBadPoint(point => { delete point.household_costs })],
  ['a point with no rent', oneBadPoint(point => { delete point.household_costs.rent })],
  ['a point with no childcare fees', oneBadPoint(point => { point.household_costs.childcare = null })],
])('refuses %s with a plain error and no partial chart', async (_name, answer) => {
  const onCoarse = vi.fn()
  const fetch = vi.fn(answer)
  vi.stubGlobal('fetch', fetch)
  await expect(calculateNzSeries(baseUrl, inputs, { onCoarse })).rejects.toThrow('Please try again.')
  expect(onCoarse).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledOnce()
})

test('takes rent and childcare fees off once, to the cent', async () => {
  vi.stubGlobal('fetch', async () => Response.json({
    step_annual: 500,
    data: [0, 500].map(earned_income => ({
      earned_income, partner_wages: 0, net_resources: 59504.02 + earned_income,
      household_costs: { rent: 23400.1, childcare: 21840.2 },
    })),
  }))
  const { data } = await calculateNzSeries(baseUrl, inputs)
  expect(data.map(point => point.net_resources)).toEqual([14263.72, 14763.72])
})

test('cancelling between retries sends nothing more', async () => {
  vi.useFakeTimers()
  const controller = new AbortController()
  const fetch = vi.fn(async () => failed(503))
  vi.stubGlobal('fetch', fetch)
  const result = calculateNzSeries(baseUrl, inputs, { signal: controller.signal })
  await vi.advanceTimersByTimeAsync(100)
  controller.abort()
  await expect(settle(result)).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetch).toHaveBeenCalledOnce()
})

test('cancelling a request does not count as a lost connection', async () => {
  const controller = new AbortController()
  const fetch = vi.fn(async () => {
    controller.abort()
    throw controller.signal.reason
  })
  vi.stubGlobal('fetch', fetch)
  await expect(calculateNzSeries(baseUrl, inputs, { signal: controller.signal }))
    .rejects.toMatchObject({ name: 'AbortError' })
  expect(fetch).toHaveBeenCalledOnce()
})

test('cancelling while the initial response is in flight skips the coarse update and refinements', async () => {
  const controller = new AbortController()
  const onCoarse = vi.fn()
  const fetch = vi.fn(async (_url, options) => {
    controller.abort()
    return profileResponse(JSON.parse(options.body))
  })
  vi.stubGlobal('fetch', fetch)
  await expect(calculateNzSeries(baseUrl, inputs, { signal: controller.signal, onCoarse }))
    .rejects.toMatchObject({ name: 'AbortError' })
  expect(onCoarse).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledOnce()
})

test('a calculator that never answers gets one coarser try, then an error', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn(() => new Promise(() => {}))
  vi.stubGlobal('fetch', fetch)
  const result = calculateNzSeries(baseUrl, inputs)
  const rejects = expect(result).rejects.toThrow('did not respond')
  await vi.advanceTimersByTimeAsync(59_999)
  expect(stepsOf(fetch)).toEqual([500, 2500])
  await vi.advanceTimersByTimeAsync(1)
  await rejects
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch.mock.calls.every(([, { signal }]) => signal.aborted)).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

test('an answer that starts but never finishes counts as no answer', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn(replay).mockResolvedValueOnce({ ok: true, status: 200, text: () => new Promise(() => {}) })
  vi.stubGlobal('fetch', fetch)
  const series = await settle(calculateNzSeries(baseUrl, inputs))
  expect(stepsOf(fetch).slice(0, 2)).toEqual([500, 2500])
  expect(series.step_annual).toBe(2500)
})

test('a finer check that never finishes keeps the first chart and says so', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn(() => new Promise(() => {})).mockImplementationOnce(replay)
  vi.stubGlobal('fetch', fetch)
  const series = await settle(calculateNzSeries(baseUrl, inputs))
  expect(series.data.length).toBeGreaterThan(100)
  expect(series.refinement_failed_zone_count).toBeGreaterThan(0)
  expect(series.refinement_error).toContain('did not respond')
})

test('a large family with a very high chart maximum starts with wider steps', async () => {
  const six = { ...inputs, child_ages: Array(6).fill(3), childcare_hours: Array(6).fill(10) }
  // The service accepts up to 2,500 pay points times children in paid care.
  expect(needsWiderStep({ ...six, maxPay: 207_500 })).toBe(false)
  expect(needsWiderStep({ ...six, maxPay: 207_501 })).toBe(true)
  expect(needsWiderStep({ ...inputs, maxPay: 1_000_000 })).toBe(false)
  expect((1_000_000 / 2500 + 1) * 6).toBeLessThanOrEqual(2500)

  vi.useFakeTimers()
  const fetch = vi.fn(async () => failed(504))
  vi.stubGlobal('fetch', fetch)
  await expect(settle(calculateNzSeries(baseUrl, { ...six, maxPay: 1_000_000 }))).rejects.toThrow()
  // Asking for the same step again would only time out again.
  expect(stepsOf(fetch)).toEqual([2500])
})

test('sends the weekly rent people see, even when they entered it by the month', async () => {
  const fetch = vi.fn(replay)
  vi.stubGlobal('fetch', fetch)
  await calculateNzSeries(baseUrl, { ...inputs, weekly_rent: 900.17 * 12 / 52 })
  const rents = fetch.mock.calls.map(([, options]) => JSON.parse(options.body).household.weekly_rent)
  expect(rents.length).toBeGreaterThan(1)
  expect(new Set(rents)).toEqual(new Set([207.73]))
})

// A made-up service where every NZ$500 of pay loses NZ$1,000, so every cliff joins
// one zone as long as the chart. It refuses the requests the real service refuses.
test.each([
  [6, 207_500, 500, 100], [6, 1_000_000, 2500, 500], [2, 600_000, 500, 100], [0, 1_000_000, 500, 100],
])('a cliff zone as long as the chart stays within the service’s limits: %i in care, up to $%i', async (
  inCare, maxPay, step, refined,
) => {
  const refused = []
  const fetch = vi.fn(async (_url, options) => {
    const { min_earned_income: min = 0, max_earned_income: max, step } = JSON.parse(options.body)
    const points = Math.ceil((max - min) / step) + 1
    if (points > 2001 || points * inCare > 2500) {
      refused.push([min, max, step])
      return failed(400)
    }
    const data = []
    for (let wages = min; ; wages = Math.min(wages + step, max)) {
      data.push({
        earned_income: wages, partner_wages: 0, net_resources: 5_000_000 - 2 * wages,
        household_costs: { rent: 0, childcare: 0 },
      })
      if (wages === max) return Response.json({ data, step_annual: step })
    }
  })
  vi.stubGlobal('fetch', fetch)
  const result = await calculateNzSeries(baseUrl, {
    ...inputs, partner_wages: 0, maxPay,
    child_ages: Array(6).fill(3), childcare_hours: Array.from({ length: 6 }, (_, i) => i < inCare ? 10 : 0),
  })
  expect(refused).toEqual([])
  expect(result).toMatchObject({
    step_annual: step, refined_step_annual: refined, refinement_zone_count: 1, refinement_failed_zone_count: 0,
  })
  const wages = result.data.map(point => point.earned_income)
  expect(new Set(wages).size).toBe(wages.length)
  expect(wages.at(-1)).toBe(maxPay)
})
