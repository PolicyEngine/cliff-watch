// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, test, vi } from 'vitest'
import App from '../App'
import { calculateSeries } from '../dataLookup'
import { drawCliffWatchSample, getCliffWatchSample } from '../wizard/sampleHousehold'

const metadata = {
  year: 2026,
  states: [{ code: 'GA', name: 'Georgia' }, { code: 'VA', name: 'Virginia' }],
}
vi.mock('../wizard/sampleHousehold', () => ({
  drawCliffWatchSample: vi.fn(),
  getCliffWatchSample: vi.fn(),
}))
vi.mock('../dataLookup', async importOriginal => ({
  ...await importOriginal(), loadMetadata: async () => metadata, calculateSeries: vi.fn(),
}))
vi.mock('../sampleSeries', async importOriginal => ({
  ...await importOriginal(),
  calculateSeriesForSample: vi.fn((...args) => calculateSeries(...args)),
}))
vi.mock('./ResultsPanel', () => ({ default: () => null }))

const sample = {
  id: 'VA-6', provenance: { year: 2024, dataset: 'populace_us_2024', buildId: 'test-release-2024' },
  draft: {
    state: 'VA', zip: null, county: null, maritalStatus: 'single', year: 2024,
    people: [{ id: 'adult-1', kind: 'adult', age: 40, employmentIncome: 520 }],
  },
}
const household = '?s=GA&zip=30303&ms=unmarried&p=30:a::0'

const LOCATION = 'Where does the household live?'
const MARITAL = 'Are you married?'
const ADULTS = 'Who are the adults?'
const DEPENDENTS = 'Any dependents?'
const REVIEW = 'Review and calculate'

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  Element.prototype.scrollIntoView = vi.fn()
  calculateSeries.mockResolvedValue({ data: [{ earned_income: 0, net_resources: 1234 }], step_annual: 100 })
  drawCliffWatchSample.mockResolvedValue(sample)
  getCliffWatchSample.mockResolvedValue(sample)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.clearAllMocks()
})

async function mount(query = '') {
  window.history.replaceState(null, '', '/' + query)
  await act(async () => root.render(<App />))
  await act(async () => { await vi.dynamicImportSettled() })
}

const heading = () => host.querySelector('.wizard-step-heading h3')
const samplePanel = () => host.querySelector('.sample-results-controls')

// A real press focuses the button first, so removing it drops focus to the body.
async function press(label) {
  const button = [...host.querySelectorAll('button')].find(item => item.textContent.startsWith(label))
  assert.ok(button, `Missing button: ${label}`)
  assert.equal(button.disabled, false, `Disabled button: ${label}`)
  await act(async () => {
    button.focus()
    button.click()
  })
}

async function fill(selector, value) {
  const input = host.querySelector(selector)
  await act(async () => {
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function assertStep(title) {
  assert.equal(heading()?.textContent, title)
}

// Compare by identity: a failed assert.equal would print the whole element tree.
function assertFocused(element) {
  const { activeElement } = document
  assert.ok(activeElement === element, `Focus is on ${activeElement.outerHTML.slice(0, 80)}`)
}

function assertMovedTo(title) {
  assertStep(title)
  assertFocused(heading())
}

async function openReview(query = household) {
  await mount(query)
  for (let i = 0; i < 4; i++) await press('Continue')
  assertStep(REVIEW)
}

test.each([
  ['a blank form', ''],
  ['a shared household', household],
])('first load of %s leaves focus alone', async (_label, query) => {
  await mount(query)
  assertStep(LOCATION)
  assertFocused(document.body)
})

test('a sample restored from its link focuses the sample panel, then Edit household focuses the review', async () => {
  await mount()
  await press('Try a sample household')
  assertFocused(samplePanel())
  const link = window.location.hash
  await act(async () => root.unmount())
  root = createRoot(host)
  await mount(link)
  assert.ok(samplePanel())
  assert.ok(!heading())
  assertFocused(samplePanel())
  await press('Edit household')
  assertMovedTo('Edit household')
})

test('Continue, Back and Reset focus the heading of the step they open', async () => {
  await mount(household)
  for (const title of [MARITAL, ADULTS, DEPENDENTS, REVIEW]) {
    await press('Continue')
    assertMovedTo(title)
  }
  for (const title of [DEPENDENTS, ADULTS, MARITAL, LOCATION]) {
    await press('Back')
    assertMovedTo(title)
  }
  await press('Continue')
  await press('Reset')
  assertMovedTo(LOCATION)
})

test('typing in a step keeps focus in the field', async () => {
  await mount(household)
  await press('Continue')
  await press('Back')
  await fill('#zip', '30309')
  assertFocused(host.querySelector('#zip'))
})

test('a marital status card and No dependents focus the heading of the step they open', async () => {
  await mount(household)
  await press('Continue')
  await press('Unmarried')
  assertMovedTo(ADULTS)
  await press('Continue')
  await press('No dependents')
  assertMovedTo(REVIEW)
})

test.each([
  ['Location', LOCATION],
  ['Marital status', MARITAL],
  ['Adults', ADULTS],
  ['Dependents', DEPENDENTS],
])('opening %s from the review focuses its heading and one Continue returns', async (item, title) => {
  await openReview()
  await press(item)
  assertMovedTo(title)
  await press('Continue')
  assertMovedTo(REVIEW)
})

test('changing the ZIP code from the review returns there in one press', async () => {
  await openReview()
  await press('Location')
  await fill('#zip', '23219')
  await press('Continue')
  assertMovedTo(REVIEW)
  assert.match(host.querySelector('.wizard-review-item').textContent, /23219, Virginia/)
})

test('choosing Married from the review asks for the spouse’s age, then returns in one press', async () => {
  await openReview()
  await press('Marital status')
  await press('Married')
  assertMovedTo(ADULTS)
  await fill('[aria-label="Adult 2 (spouse) age"]', '35')
  await press('Continue')
  assertMovedTo(REVIEW)
})

test('a marital status card returns to the review when the household is still complete', async () => {
  await openReview()
  await press('Marital status')
  await press('Unmarried')
  assertMovedTo(REVIEW)
})

test('Back from an answer opened in the review still leaves one press to return', async () => {
  await openReview()
  await press('Adults')
  await press('Back')
  assertStep(MARITAL)
  await press('Continue')
  assertMovedTo(REVIEW)
})

test.each(['17', '30.5', ''])('an adult age of %s left with Back returns to Adults before the review', async (age) => {
  await openReview()
  await press('Adults')
  await fill('[aria-label="Adult 1 age"]', age)
  await press('Back')
  assertStep(MARITAL)
  await press('Continue')
  assertMovedTo(ADULTS)
  await fill('[aria-label="Adult 1 age"]', '31')
  await press('Back')
  await press('Continue')
  assertMovedTo(REVIEW)
})

test('a dependent age left with Back returns to Dependents until it is a whole number', async () => {
  await openReview(`${household},5:c::0`)
  await press('Dependents')
  await fill('[aria-label="Dependent 1 age"]', '1.5')
  await press('Back')
  await press('Continue')
  assertMovedTo(DEPENDENTS)
  await press('Continue')
  assertStep(DEPENDENTS)
  await fill('[aria-label="Dependent 1 age"]', '2')
  await press('Continue')
  assertMovedTo(REVIEW)
})

test('after returning to the review, Back and Continue go one step at a time', async () => {
  await openReview()
  await press('Location')
  await press('Continue')
  assertStep(REVIEW)
  await press('Back')
  await press('Back')
  assertStep(ADULTS)
  await press('Continue')
  assertStep(DEPENDENTS)
})

test('a household started after a reset goes through every step', async () => {
  await openReview()
  await press('Location')
  await press('Reset')
  await fill('#zip', '30303')
  await press('Continue')
  await press('Unmarried')
  await fill('[aria-label="Adult 1 age"]', '30')
  await press('Continue')
  assertStep(DEPENDENTS)
})

test('an edited sample household updates the chart in one press', async () => {
  await mount()
  await press('Try a sample household')
  await press('Edit household')
  await press('Location')
  assertMovedTo(LOCATION)
  await fill('#zip', '30303')
  await press('Update chart')
  assert.equal(calculateSeries.mock.lastCall[0].zip, '30303')
  assert.ok(!host.querySelector('form'))
  assertFocused(samplePanel())
})

const family = '?s=GA&zip=30303&ms=married&p=30:a::0,57:a::123,12:c::45&rent=100'
const moneyMoves = [
  [ADULTS, '#adult-1-earned-income', 'Back', MARITAL],
  [DEPENDENTS, '#dependent-2-earned-income', 'Back', ADULTS],
  [REVIEW, '#rent_annual', 'Back', DEPENDENTS],
  [REVIEW, '#rent_annual', 'Location', LOCATION],
  [REVIEW, '#rent_annual', 'Marital status', MARITAL],
  [REVIEW, '#rent_annual', 'Adults', ADULTS],
  [REVIEW, '#rent_annual', 'Dependents', DEPENDENTS],
]

for (const [step, selector, button, destination] of moneyMoves) {
  test.each([
    ['negative', '12'],
    ['negative', ''],
    ['unfinished', '12'],
    ['unfinished', ''],
  ])(`${step} blocks ${button} for %s money until changed to "%s"`, async (kind, correction) => {
    await mount(family)
    for (let i = 0; i < [LOCATION, MARITAL, ADULTS, DEPENDENTS, REVIEW].indexOf(step); i++) {
      await press('Continue')
    }
    assertStep(step)
    const field = host.querySelector(selector)
    const details = field.closest('details')
    if (details) details.open = true
    const report = vi.spyOn(field, 'reportValidity')
    const raw = kind === 'negative' ? '-5' : ''
    if (kind === 'unfinished') {
      // jsdom cannot type a lone minus or dispatch its native invalid event.
      Object.defineProperty(field, 'validity', { configurable: true, value: { valid: false, badInput: true } })
      report.mockImplementation(() => {
        field.dispatchEvent(new Event('invalid', { cancelable: true }))
        return false
      })
    }
    await fill(selector, raw)
    if (details) details.open = false
    await press(button)
    assertStep(step)
    assert.equal(field.value, raw)
    assert.equal(report.mock.calls.length, 1)
    if (details) assert.ok(details.open)
    delete field.validity
    await fill(selector, correction)
    await press(button)
    assertMovedTo(destination)
  })
}

test('only the first invalid money box reports an error', async () => {
  await openReview()
  await fill('#rent_annual', '-5')
  await fill('#chart_max_earned_income', '0')
  const first = vi.spyOn(host.querySelector('#chart_max_earned_income'), 'reportValidity')
  const second = vi.spyOn(host.querySelector('#rent_annual'), 'reportValidity')
  await press('Back')
  assertStep(REVIEW)
  assert.equal(first.mock.calls.length, 1)
  assert.equal(second.mock.calls.length, 0)
})

test('Reset discards invalid rent', async () => {
  await openReview()
  await fill('#rent_annual', '-5')
  await press('Reset')
  assertMovedTo(LOCATION)
})
