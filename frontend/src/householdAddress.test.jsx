// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import Page from '../app/page.jsx'
import App from './App'
import { calculateSeries } from './dataLookup'
import { buildShareUrl, decodeInputs, syncUrlToInputs } from './utils/urlState'

vi.mock('../app/ClientApp', () => ({ default: () => null }))
vi.mock('./dataLookup', async (importOriginal) => ({
  ...(await importOriginal()),
  loadMetadata: async () => ({
    year: 2026,
    defaults: { series_step: 1000 },
    states: [{ code: 'GA', name: 'Georgia' }],
    programs: [{ key: 'snap', label: 'SNAP' }],
  }),
  calculateSeries: vi.fn(),
}))
vi.mock('./sampleSeries', async (importOriginal) => ({
  ...(await importOriginal()),
  calculateSeriesForSample: vi.fn((...args) => calculateSeries(...args)),
}))
vi.mock('./components/BenefitChart', () => ({ default: () => null }))

const HOUSEHOLD = 's=GA&zip=30303&ms=unmarried&p=30:a::0&rent=1000'
const address = () => window.location.pathname + window.location.search + window.location.hash
const open = url => window.history.replaceState(null, '', url)
// Run the script the page really emits, before the app or Analytics starts.
const runPageScript = () => {
  const page = new DOMParser().parseFromString(renderToStaticMarkup(<Page />), 'text/html')
  const scripts = [...page.querySelectorAll('script:not([type])')]
  expect(scripts).toHaveLength(1)
  window.eval(scripts[0].textContent)
}

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  Element.prototype.scrollIntoView = vi.fn()
  calculateSeries.mockResolvedValue({ data: [], step_annual: 1000 })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  calculateSeries.mockReset()
  open('/')
})

test('an older link’s household moves after the #, and campaign tags stay', () => {
  open(`/us/cliffwatch?${HOUSEHOLD}&utm_source=newsletter&gclid=abc`)
  runPageScript()
  expect(window.location.search).toBe('?utm_source=newsletter&gclid=abc')
  expect(decodeInputs(window.location.hash.slice(1))).toEqual(decodeInputs(HOUSEHOLD))
})

test('Analytics’ copy of replaceState never sees the older address', () => {
  open(`/us/cliffwatch?${HOUSEHOLD}`)
  const wrapped = vi.spyOn(window.history, 'replaceState')
  runPageScript()
  expect(window.location.search).toBe('')
  expect(wrapped).not.toHaveBeenCalled()
})

test.each([
  ['a newer link', `/us/cliffwatch#${HOUSEHOLD}`, `/us/cliffwatch#${HOUSEHOLD}`],
  ['a newer link with a campaign tag', `/us/cliffwatch?utm_source=x#${HOUSEHOLD}`, `/us/cliffwatch?utm_source=x#${HOUSEHOLD}`],
  ['a newer link with an unknown tag', `/us/cliffwatch?mc_cid=1#${HOUSEHOLD}`, null],
  ['a page with no household', '/us/cliffwatch', '/us/cliffwatch'],
])('%s keeps its household', (_label, url, expected) => {
  open(url)
  runPageScript()
  if (expected) expect(address()).toBe(expected)
  else expect(decodeInputs(window.location.hash.slice(1))).toEqual(decodeInputs(HOUSEHOLD))
})

test('edits and share links keep the household out of the ? part', () => {
  open('/us/cliffwatch?utm_source=newsletter')
  const inputs = decodeInputs(HOUSEHOLD)
  syncUrlToInputs(inputs)
  expect(window.location.search).toBe('?utm_source=newsletter')
  expect(decodeInputs(window.location.hash.slice(1))).toEqual(inputs)
  const share = new URL(buildShareUrl(inputs))
  expect(share.search).toBe('')
  expect(decodeInputs(share.hash.slice(1))).toEqual(inputs)
})

test('opening another household link in the same tab loads that household', async () => {
  open(`/us/cliffwatch#${HOUSEHOLD}`)
  await act(async () => root.render(<App />))
  await act(async () => { await vi.dynamicImportSettled() })
  expect(calculateSeries.mock.lastCall[0].zip).toBe('30303')
  await act(async () => {
    window.location.hash = HOUSEHOLD.replace('30303', '30044')
    await new Promise(resolve => window.addEventListener('hashchange', resolve, { once: true }))
  })
  await act(async () => { await vi.dynamicImportSettled() })
  expect(calculateSeries.mock.lastCall[0].zip).toBe('30044')
})
