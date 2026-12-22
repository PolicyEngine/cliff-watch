import { afterEach, expect, test, vi } from 'vitest'
import { inputsFromProfile } from './nzHousehold.js'
import { NZ_COLUMNS, getNzProfile, hydrateNzProfileSeries } from './nzProfiles.js'
import { calculateNzSeries } from './nzSeries.js'

const baseUrl = 'https://nz.example/calculator/'
const profile = getNzProfile('partners')
const inputs = inputsFromProfile(profile)

// Replay the partner profile in service coordinates. The wire's top-level
// balance is after costs, even when a nested scenario shows a larger amount.
function profileResponse({ min_earned_income: min = 0, max_earned_income: max, step }) {
  const { partner_wages } = profile.household
  const data = profile.rows.flatMap(row => {
    const earned_income = row[0] - partner_wages
    if (earned_income < min || earned_income > max || (earned_income - min) % step) return []
    return [{
      ...Object.fromEntries(NZ_COLUMNS.map((column, i) => [column, row[i]])),
      earned_income,
      partner_wages,
      household_costs: profile.household_costs,
      receiving: { net_resources: row[1] + 35000 },
      without_benefit: { net_resources: row[1] + 35100 },
    }]
  })
  return Response.json({ data, step_annual: step })
}

afterEach(() => vi.unstubAllGlobals())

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
    expect(options.signal).toBe(signal)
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

test.each([400, 422, 500, 504])('surfaces a %i sentence without retrying', async status => {
  const message = 'The calculator could not calculate this case.'
  const fetch = vi.fn(async () => Response.json({ error: message }, { status }))
  vi.stubGlobal('fetch', fetch)
  await expect(calculateNzSeries(baseUrl, inputs)).rejects.toThrow(message)
  expect(fetch).toHaveBeenCalledOnce()
})

test('a network error, HTML or unusable data gives a plain error and no partial chart', async () => {
  const onCoarse = vi.fn()
  const fetch = vi.fn()
    .mockRejectedValueOnce(new TypeError('fetch failed'))
    .mockResolvedValueOnce(new Response('<html>Unavailable</html>', { status: 502 }))
    .mockResolvedValueOnce(Response.json({ data: [null, null], step_annual: 500 }))
  vi.stubGlobal('fetch', fetch)
  for (let i = 0; i < 3; i++) {
    await expect(calculateNzSeries(baseUrl, inputs, { onCoarse })).rejects.toThrow('Please try again.')
  }
  expect(onCoarse).not.toHaveBeenCalled()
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
