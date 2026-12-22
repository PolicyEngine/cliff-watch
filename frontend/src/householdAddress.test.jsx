// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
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

const mountApp = async () => {
  await act(async () => root.render(<App />))
  await act(async () => { await vi.dynamicImportSettled() })
}
// The browser changes the address at once and tells the page about it later.
const hashChanged = () => new Promise(resolve => window.addEventListener('hashchange', resolve, { once: true }))
const follow = async (go) => {
  await act(async () => { go(); await hashChanged() })
  await act(async () => { await vi.dynamicImportSettled() })
}
const typeZip = (value) => {
  const field = host.querySelector('#zip')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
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
  open(`/us/cliffwatch?${HOUSEHOLD}&utm_source=newsletter&gclid=abc&msclkid=def`)
  runPageScript()
  expect(window.location.search).toBe('?utm_source=newsletter&gclid=abc&msclkid=def')
  expect(decodeInputs(window.location.hash.slice(1))).toEqual(decodeInputs(HOUSEHOLD))
})

test('an older link that starts with ?? keeps its first answer, and a tag with a hyphen stays', () => {
  open(`/us/cliffwatch??zip=30303&s=GA&utm_source-platform=x`)
  runPageScript()
  expect(address()).toBe('/us/cliffwatch?utm_source-platform=x#zip=30303&s=GA')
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

test.each(['zip', 'p', 'section=questions', '_gl=1*x'])('an older link keeps its household when #%s follows it', (anchor) => {
  open(`/us/cliffwatch?${HOUSEHOLD}#${anchor}`)
  runPageScript()
  expect(window.location.search).toBe('')
  expect(decodeInputs(window.location.hash.slice(1))).toEqual(decodeInputs(HOUSEHOLD))
})

// Each name the page uses, alone: people share links before they finish the form.
test.each([
  's=GA', 'county=FULTON_COUNTY_GA', 'zip=303', 'fs=JOINT', 'ms=married', 'p=30:a::0',
  'pm=none', 'sp=snap', 'esi=1', 'rent=1000', 'max=100000',
])('a half-finished household, #%s, survives an unknown tag', (household) => {
  open(`/us/cliffwatch?mc_cid=1#${household}`)
  runPageScript()
  expect(address()).toBe(`/us/cliffwatch#${household}`)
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

test('an edit writes the address without the router, so a link opened straight after it wins', () => {
  window.history.replaceState({ router: 'kept' }, '', '/us/cliffwatch')
  // Next replaces this method and writes the same address again soon after.
  const wrapped = vi.spyOn(window.history, 'replaceState')
  syncUrlToInputs(decodeInputs(HOUSEHOLD))
  expect(decodeInputs(window.location.hash.slice(1))).toEqual(decodeInputs(HOUSEHOLD))
  expect(wrapped).not.toHaveBeenCalled()
  expect(window.history.state).toEqual({ router: 'kept' })
})

test('opening another household link in the same tab loads it, and Back returns to the first', async () => {
  open(`/us/cliffwatch#${HOUSEHOLD}`)
  await mountApp()
  expect(calculateSeries.mock.lastCall[0].zip).toBe('30303')
  await follow(() => { window.location.hash = HOUSEHOLD.replace('30303', '30044') })
  expect(calculateSeries.mock.lastCall[0].zip).toBe('30044')
  await follow(() => window.history.back())
  expect(calculateSeries.mock.lastCall[0].zip).toBe('30303')
})

test('a plain anchor, and Back from it, leave the household and its results alone', async () => {
  open(`/us/cliffwatch#${HOUSEHOLD}`)
  await mountApp()
  const start = address()
  const field = host.querySelector('#zip')
  for (const go of [
    () => { window.location.hash = 'zip' },
    () => { window.location.hash = 'section=questions' },
    () => window.history.back(),
    () => window.history.back(),
  ]) await follow(go)
  expect(address()).toBe(start)
  expect(host.querySelector('#zip')).toBe(field)
  expect(calculateSeries).toHaveBeenCalledTimes(1)
})

test('an edit still being saved does not replace a link that has just been opened', async () => {
  open(`/us/cliffwatch#${HOUSEHOLD}`)
  await mountApp()
  const next = HOUSEHOLD.replace('30303', '30044')
  const changed = hashChanged()
  act(() => {
    window.location.hash = next
    typeZip('30305')
  })
  expect(window.location.hash).toBe(`#${next}`)
  await act(async () => { await changed })
  await act(async () => { await vi.dynamicImportSettled() })
  expect(calculateSeries.mock.lastCall[0].zip).toBe('30044')
  expect(host.querySelector('#zip').value).toBe('30044')
  // The page can write the address again.
  await act(async () => typeZip('30305'))
  expect(decodeInputs(window.location.hash.slice(1)).zip).toBe('30305')
})

test('every form names a destination without the household', async () => {
  open(`/us/cliffwatch#${HOUSEHOLD}`)
  await mountApp()
  expect([...host.querySelectorAll('form')].map(form => form.action)).toEqual([`${window.location.origin}/`])
  const files = readdirSync(import.meta.dirname, { recursive: true }).filter(name => /(?<!\.test)\.jsx$/.test(name))
  const code = files.map(name => readFileSync(`${import.meta.dirname}/${name}`, 'utf8')).join('\n')
  expect(code).toContain('<form')
  expect(code).not.toMatch(/<form(?!\s+action=\{FORM_ACTION\})/)
})
