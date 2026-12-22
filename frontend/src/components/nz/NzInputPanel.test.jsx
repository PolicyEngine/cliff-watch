// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { blankInputs, inputsFromProfile } from '../../utils/nzHousehold'
import { getNzProfile } from '../../utils/nzProfiles'
import NzInputPanel from './NzInputPanel'

let root, host, calculate

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  calculate = vi.fn()
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

async function render(sample) {
  const initial = inputsFromProfile(getNzProfile(sample))
  function Form() {
    const [draft, setDraft] = useState(initial)
    return <NzInputPanel draft={draft} onDraftChange={setDraft} onCalculate={calculate} />
  }
  await act(async () => root.render(<Form />))
  return initial
}

const field = selector => host.querySelector(selector)
const click = label => act(async () => {
  const button = [...host.querySelectorAll('button')].find(b => b.textContent.startsWith(label))
  expect(button, label).toBeDefined()
  button.click()
})
const submit = () => act(async () => field('form').requestSubmit())
async function openDependents() {
  await render('three')
  await submit()
  await submit()
  await submit()
}

const enter = (selector, value) => act(async () => {
  const control = field(selector)
  control.focus()
  // Simulate an edit without updating React's value tracker first.
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value').set.call(control, String(value))
  control.dispatchEvent(new Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
})
const description = control => (control.getAttribute('aria-describedby') || '').split(/\s+/)
  .map(id => document.getElementById(id)?.textContent).join(' ')

test('all five steps label their fields and submit the selected sample unchanged', async () => {
  const sample = await render('partners')
  for (const step of ['Location', 'Partner', 'Adults', 'Dependents', 'Review']) {
    expect(field('[role=progressbar]').getAttribute('aria-valuetext')).toBe(step)
    for (const control of host.querySelectorAll('input, select')) {
      expect([...control.labels].some(label => label.textContent.trim()), control.id).toBe(true)
      for (const id of control.getAttribute('aria-describedby')?.split(/\s+/) || []) {
        expect(document.getElementById(id)?.textContent.trim(), id).toBeTruthy()
      }
    }
    await submit()
  }
  expect(calculate).toHaveBeenCalledExactlyOnceWith(sample)
})

test('reset starts a fresh household and monthly rent keeps its precision through review', async () => {
  await render('example')
  await enter('#expense-period', 'month')
  await click('Reset')
  expect(field('#area').value).toBe('')
  expect(field('#expense-period').value).toBe('week')
  await enter('#area', 3)
  await enter('#weekly_rent', 100000.01)
  await submit()
  expect(field('#weekly_rent').validity.rangeOverflow).toBe(true)
  await enter('#expense-period', 'month')
  expect(field('#weekly_rent').value).toBe('')
  expect(field('#weekly_rent').hasAttribute('aria-invalid')).toBe(false)
  await enter('#expense-period', 'week')
  await enter('#weekly_rent', 100000)
  await enter('#expense-period', 'month')
  expect(field('#weekly_rent').value).toBe('433333.33')
  await enter('#weekly_rent', '900.17')
  await submit()
  await click('Single adult')
  await enter('[aria-label="Adult 1 age"]', 30)
  await enter('#hourly_wage', '25.50')
  await submit()
  await click('No dependents')
  field('details').open = true
  await enter('#cash_assets', '1234.56')
  await enter('#maxPay', 1000001)
  field('details').open = false
  await submit()
  expect(calculate).not.toHaveBeenCalled()
  expect(field('details').open).toBe(true)
  await enter('#maxPay', 125000)
  await submit()
  expect(calculate).toHaveBeenCalledExactlyOnceWith({
    ...blankInputs(), area: 3, partners: false, adult_ages: [30], hourly_wage: 25.5,
    weekly_rent: 900.17 * 12 / 52, cash_assets: 1234.56, maxPay: 125000,
  })
})

test.each([[1, 18], [2, 19]])('adult %i aged %i rules out an existing Jobseeker selection', async (adult, age) => {
  await render('partners')
  await submit()
  await submit()
  const selector = `[aria-label="Adult ${adult} age"]`
  await enter(selector, 17)
  expect(field(selector).getAttribute('aria-invalid')).toBe('true')
  expect(description(field(selector))).toContain('18')
  await enter(selector, age)
  await submit()
  await submit()
  expect(field('#benefit option[value="jobseeker_support"]').disabled).toBe(true)
  expect(description(field('#benefit'))).toContain(
    "We can't model Jobseeker Support for people aged 18 or 19 yet, because it now depends on their parents' income.",
  )
  expect(field('#benefit').value).toBe('none')
  await submit()
  expect(calculate.mock.lastCall[0].benefit).toBe('none')
})

test('a working partner requires hours and rules out Sole Parent Support until removed', async () => {
  await render('example')
  await submit()
  await click('Couple')
  await enter('[aria-label="Adult 2 age"]', 32)
  await enter('#partner_wages', '24500.50')
  await submit()
  for (const hours of ['', 0.001, 169]) {
    await enter('#partner_hours', hours)
    await submit()
    expect(field('#partner_hours').validity.valid).toBe(false)
  }
  await enter('#partner_hours', 16.5)
  await submit()
  expect(field('#benefit').value).toBe('none')
  expect(field('#benefit option[value="sole_parent_support"]:enabled')).toBeNull()
  await click('Partner')
  await click('Single adult')
  await submit()
  expect(field('#partner_hours')).toBeNull()
  await submit()
  await enter('#benefit', 'sole_parent_support')
  await submit()
  expect(calculate.mock.lastCall[0]).toMatchObject({
    adult_ages: [30], partners: false, partner_wages: 0, partner_hours: 0, benefit: 'sole_parent_support',
  })
})

test('care follows each child through edits and removal, and unused fees drop out', async () => {
  await openDependents()
  expect(description(field('#childcare_hours_0'))).toContain('20 Hours ECE')
  for (const hours of [2.99, 80.01]) {
    await enter('#childcare_hours_1', hours)
    await submit()
    expect(field('#childcare_hours_1').validity.valid).toBe(false)
  }
  await enter('#childcare_hours_1', 20.5)
  await enter('#childcare_hourly_fee', 200.01)
  await submit()
  expect(field('#childcare_hourly_fee').validity.valid).toBe(false)
  await enter('#childcare_hourly_fee', '8.75')
  await click('Remove')
  expect(field('#childcare_hours_0').value).toBe('20.5')
  await enter('[aria-label="Dependent 1 age"]', 5)
  expect(field('#childcare_hours_0')).toBeNull()
  expect(field('#childcare_hourly_fee')).toBeNull()
  await submit()
  await submit()
  expect(calculate.mock.lastCall[0]).toMatchObject({
    child_ages: [5, 9], childcare_hours: [0, 0], childcare_hourly_fee: 0,
  })
})

test('a household can include up to six children, including an infant', async () => {
  await openDependents()
  for (let i = 4; i <= 6; i++) {
    await click('Add dependent')
    await enter(`[aria-label="Dependent ${i} age"]`, i === 6 ? 0 : 17)
  }
  expect(field('.member-add-btn').disabled).toBe(true)
  await enter('#childcare_hours_5', 3)
  await enter('#childcare_hourly_fee', 9.75)
  await submit()
  await submit()
  expect(calculate.mock.lastCall[0]).toMatchObject({
    child_ages: [1, 4, 9, 17, 17, 0], childcare_hours: [15, 12, 0, 0, 0, 3], childcare_hourly_fee: 9.75,
  })
})
