// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, test, vi } from 'vitest'
import App from '../App'
import { calculateSeries } from '../dataLookup'
import { decodeInputs } from '../utils/urlState'

vi.mock('../dataLookup', async importOriginal => ({
  ...await importOriginal(),
  loadMetadata: async () => ({ year: 2026, defaults: { chart_max_earned_income: 160000 } }),
  calculateSeries: vi.fn(),
}))
vi.mock('./ResultsPanel', () => ({ default: () => null }))

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  Element.prototype.scrollIntoView = vi.fn()
  calculateSeries.mockResolvedValue({ data: [], step_annual: 500 })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

async function mount(query) {
  window.history.replaceState(null, '', '/?s=GA&zip=30303&' + query)
  await act(async () => root.render(<App />))
  await act(async () => { await vi.dynamicImportSettled() })
}

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.clearAllMocks()
})

const current = () => decodeInputs(window.location.hash.slice(1))
const blur = field => act(async () => field.blur())
const submit = () => act(async () => host.querySelector('form').requestSubmit())

async function input(field, raw) {
  await act(async () => {
    field.focus()
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setValue.call(field, raw)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function changePeriod(value) {
  const period = host.querySelector('#expense-period')
  await act(async () => {
    period.focus()
    period.value = value
    period.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

test('large amounts already in cents retain every digit', async () => {
  assert.equal((await reviewRent(12345678901234.56)).value, '12345678901234.56')
})

const amounts = [
  [0, '', ''],
  [0.004, '0.01', '0.01'],
  [0.01, '0.01', '0.01'],
  [0.05, '0.05', '0.01'],
  [0.06, '0.06', '0.01'],
  [0.18, '0.18', '0.02'],
  [1.005, '1.01', '0.08'],
  [148.14, '148.14', '12.35'],
  [10001, '10001', '833.42'],
]

async function reviewRent(annual) {
  await mount(`ms=unmarried&p=30:a::0&rent=${annual}`)
  for (let i = 0; i < 4; i++) await submit()
  host.querySelector('details').open = true
  return host.querySelector('#rent_annual')
}

test.each(amounts)('annual rent of %s displays cents', async (annual, yearly) => {
  assert.equal((await reviewRent(annual)).value, yearly)
})

test.each(amounts)('monthly display preserves annual rent of %s', async (annual, yearly, monthly) => {
  const rent = await reviewRent(annual)
  await changePeriod('month')
  assert.equal(rent.value, monthly)
  await changePeriod('year')
  assert.equal(rent.value, yearly)
  assert.equal(current().rent_annual ?? 0, annual)
})

const family = 'ms=married&p=30:a::0,57:a::62725.29296875,12:c::1234.567'

test('visiting every money box preserves the opening link and calculation', async () => {
  await mount(family + '&pen=7000.835&assets=1234.567&rent=1.005&max=125000.125')
  const address = window.location.href
  const opening = structuredClone(calculateSeries.mock.calls[0])
  const expected = {
    'adult-1-earned-income': '62725.29',
    'dependent-2-earned-income': '1234.57',
    chart_max_earned_income: '125000.13',
    pension_income_annual: '7000.84',
    liquid_assets: '1234.57',
    rent_annual: '1.01',
  }
  for (let step = 0; step < 5; step++) {
    if (step === 4) host.querySelector('details').open = true
    for (const field of host.querySelectorAll('input[inputmode="decimal"]')) {
      await act(async () => {
        field.focus()
        field.click()
      })
      await blur(field)
      if (field.id in expected) {
        assert.equal(field.value, expected[field.id], field.id)
        delete expected[field.id]
      }
    }
    await submit()
    assert.equal(window.location.href, address)
  }
  assert.deepEqual(expected, {})
  assert.equal(calculateSeries.mock.calls.length, 2)
  assert.deepEqual(calculateSeries.mock.lastCall, opening)
})

test.each([
  ['12.345', '12.35', 12.345],
  ['62725.30', '62725.3', 62725.3],
])('editing rounded wages to %s sends the typed amount', async (raw, displayed, sent) => {
  await mount(family)
  await submit()
  await submit()
  const wages = host.querySelector('#adult-1-earned-income')
  assert.equal(wages.value, '62725.29')
  await input(wages, raw)
  assert.equal(wages.value, raw)
  await blur(wages)
  assert.equal(wages.value, displayed)
  await submit()
  await submit()
  await submit()
  assert.equal(calculateSeries.mock.lastCall[0].people[1].earned_income, sent)
})
