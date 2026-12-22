// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { blankInputs, hasCompleteRequiredInputs, inputsFromProfile } from '../../utils/nzHousehold'
import { getNzProfile } from '../../utils/nzProfiles'
import NzInputPanel from './NzInputPanel'

let root, host, calculate, edited

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  calculate = vi.fn()
  edited = vi.fn()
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
    return <NzInputPanel draft={draft} onDraftChange={next => { edited(); setDraft(next) }} onCalculate={calculate} />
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
const blur = selector => act(async () => field(selector).blur())
function expectError(selector, text) {
  const control = field(selector)
  expect(control.getAttribute('aria-invalid'), selector).toBe('true')
  expect(description(control)).toContain(text)
  expect([...host.querySelectorAll('[role=alert]')].map(alert => alert.textContent).join(' ')).toContain(text)
  // An error inside the label would become part of the field's name.
  for (const label of control.labels) expect(label.textContent).not.toContain(text)
}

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
  // Reading through the steps isn't an edit, so it can't clear a chart.
  expect(edited).not.toHaveBeenCalled()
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
  await enter('#cash_assets', '1234')
  expect(description(field('#maxPay'))).toContain('If you leave this blank, the chart goes up to NZ$120,000.')
  await enter('#maxPay', 1000001)
  field('details').open = false
  await submit()
  expect(calculate).not.toHaveBeenCalled()
  expect(field('details').open).toBe(true)
  await enter('#maxPay', 125000)
  await submit()
  expect(calculate).toHaveBeenCalledExactlyOnceWith({
    ...blankInputs(), area: 3, partners: false, adult_ages: [30], hourly_wage: 25.5,
    weekly_rent: 900.17 * 12 / 52, cash_assets: 1234, maxPay: 125000,
  })
})

test.each([[1, 18], [2, 19]])('adult %i aged %i rules out an existing Jobseeker selection', async (adult, age) => {
  await render('partners')
  await submit()
  await submit()
  const selector = `[aria-label="Adult ${adult} age"]`
  await enter(selector, 17)
  await submit()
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
  await enter('#partner_wages', 24500)
  await submit()
  for (const hours of ['', 0.001, 16.555, 169]) {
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
  expect(host.textContent).not.toContain('Childcare at')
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

test('clearing childcare hours to retype them keeps the fee', async () => {
  await render('two')
  for (let i = 0; i < 3; i++) await submit()
  const hours = [...host.querySelectorAll('[id^=childcare_hours_]')].map(input => '#' + input.id)
  await enter('#childcare_hourly_fee', 8.75)
  for (const selector of hours) await enter(selector, '')
  expect(field('#childcare_hourly_fee')).toBeNull()
  await enter(hours[0], 20)
  expect(field('#childcare_hourly_fee').value).toBe('8.75')
  // Retyping an age can pass through an age that has no childcare.
  const age = field('.dependent-card input[id$=-age]').value
  await enter('.dependent-card input[id$=-age]', 14)
  expect(field(hours[0])).toBeNull()
  await enter('.dependent-card input[id$=-age]', age)
  expect(field(hours[0]).value).toBe('20')
  await enter(hours[0], '')
  await submit()
  await submit()
  expect(calculate.mock.lastCall[0]).toMatchObject({ childcare_hourly_fee: 0 })
  expect(calculate.mock.lastCall[0].childcare_hours.some(Boolean)).toBe(false)
  expect(hasCompleteRequiredInputs(calculate.mock.lastCall[0])).toBe(true)
})

test('clearing the partner’s pay to retype it keeps their hours', async () => {
  await render('partners')
  await submit()
  await submit()
  await enter('#partner_wages', '')
  await enter('#partner_wages', 26000)
  await submit()
  expect(field('#partner_hours').value).toBe(String(getNzProfile('partners').household.partner_hours))
  await click('Back')
  await enter('#partner_wages', '')
  for (let i = 0; i < 3; i++) await submit()
  expect(calculate.mock.lastCall[0]).toMatchObject({ partner_wages: 0, partner_hours: 0 })
  expect(hasCompleteRequiredInputs(calculate.mock.lastCall[0])).toBe(true)
})

test('partner hours left blank stay blank once they become optional', async () => {
  await render('partners')
  for (let i = 0; i < 3; i++) await submit()
  await enter('#partner_hours', '')
  await submit()
  expectError('#partner_hours', 'Enter your partner’s weekly hours')
  await click('Remove')
  expect(field('#partner_hours').value).toBe('')
  expect(field('[role=alert]')).toBeNull()
  await submit()
  expect(field('.wizard-review-grid').textContent).not.toContain('Partner works')
  await submit()
  expect(calculate.mock.lastCall[0]).toMatchObject({ child_ages: [], partner_wages: 20000, partner_hours: 0 })
})

test('the review shows each child’s paid childcare hours', async () => {
  const { child_ages: ages, childcare_hours: hours } = await render('three')
  for (let i = 0; i < 4; i++) await submit()
  const summary = field('.wizard-review-grid').textContent
  expect(hours.filter(Boolean).length).toBeGreaterThan(1)
  ages.forEach((age, i) => {
    if (hours[i]) expect(summary).toContain(`${age} (${hours[i]} paid childcare hours/week)`)
  })
})

test('Continue stays enabled and explains each problem that stops a step', async () => {
  await render('example')
  await click('Reset')
  const continues = () => expect(field('[type=submit]').disabled).toBe(false)
  continues()
  await submit()
  expect(field('#area').validity.valueMissing).toBe(true)
  await enter('#area', 2)
  await submit()

  continues()
  expect(field('[role=alert]')).toBeNull()
  await submit()
  expect(field('[role=alert]').textContent).toContain('Choose single adult or couple')
  // The step has only buttons, so the browser can't move focus to the problem.
  expect(document.activeElement).toBe(field('#single-adult'))
  await click('Couple')
  expect(field('[role=alert]')).toBeNull()

  continues()
  await submit()
  expectError('[aria-label="Adult 1 age"]', 'Enter a whole age from 18 to 64.')
  expectError('[aria-label="Adult 2 age"]', 'Enter a whole age from 18 to 64.')
  expectError('#hourly_wage', 'Enter an hourly wage')
  await enter('[aria-label="Adult 1 age"]', 30)
  await enter('[aria-label="Adult 2 age"]', 31)
  await enter('#hourly_wage', 30)
  await enter('#partner_wages', 20000)
  expect(field('[role=alert]')).toBeNull()
  await submit()

  await click('Add a dependent')
  await enter('[aria-label="Dependent 1 age"]', 2)
  await enter('#childcare_hours_0', 2)
  continues()
  await submit()
  expectError('#childcare_hours_0', 'Enter 3 to 80 hours')
  expectError('#partner_hours', 'weekly hours, from 0.01 to 168')
  await enter('#childcare_hours_0', '')
  await enter('#partner_hours', 20)
  await submit()
  expect(field('[role=progressbar]').getAttribute('aria-valuetext')).toBe('Review')
})

test('errors wait until people leave a field, and go when it shows a valid value', async () => {
  await openDependents()
  for (const [selector, value] of [['[aria-label="Dependent 1 age"]', 18], ['#childcare_hours_0', 2]]) {
    await enter(selector, value)
    expect(field('[role=alert]')).toBeNull()
    await blur(selector)
    expect(field(selector).getAttribute('aria-invalid')).toBe('true')
    await enter(selector, selector.startsWith('#') ? 20 : 3)
    expect(field('[role=alert]')).toBeNull()
  }
  await enter('#childcare_hours_0', 2)
  await blur('#childcare_hours_0')
  // The next child takes this card and brings their own hours.
  await click('Remove')
  expect(field('#childcare_hours_0').value).toBe('12')
  expect(field('#childcare_hours_0').hasAttribute('aria-invalid')).toBe(false)
  expect(field('[role=alert]')).toBeNull()
})

test('removing a dependent takes their unfinished edit with them', async () => {
  await openDependents()
  // Both children now have the same saved hours, so only the screen differs.
  await enter('#childcare_hours_0', 12)
  await enter('#childcare_hours_0', 2)
  await blur('#childcare_hours_0')
  await click('Remove')
  expect(field('#childcare_hours_0').value).toBe('12')
  expect(field('[role=alert]')).toBeNull()
  await click('Add dependent')
  await enter('[aria-label="Dependent 3 age"]', 3)
  expect(field('#childcare_hours_2').value).toBe('')
  await submit()
  await submit()
  expect(calculate.mock.lastCall[0]).toMatchObject({ child_ages: [4, 9, 3], childcare_hours: [12, 0, 0] })
})

test('amounts stop at cents or dollars, so the review shows what is sent', async () => {
  await render('partners')
  await enter('#weekly_rent', 450.005)
  await submit()
  expectError('#weekly_rent', 'no more than two decimal places')
  await enter('#weekly_rent', 450.05)
  await submit()
  await submit()
  for (const [selector, value, message] of [
    ['#hourly_wage', 25.001, 'no more than two decimal places'], ['#hourly_wage', 1000.01, '$1,000'],
    ['#partner_wages', 20000.29, 'whole dollars'], ['#partner_wages', 1000001, '$1,000,000'],
  ]) {
    await enter(selector, value)
    await submit()
    expectError(selector, message)
  }
  await enter('#hourly_wage', 25.01)
  await enter('#partner_wages', 20029)
  await submit()
  await enter('#childcare_hours_0', 25.125)
  await submit()
  expectError('#childcare_hours_0', 'no more than two decimal places')
  await enter('#childcare_hours_0', 25.12)
  await enter('#childcare_hourly_fee', 9.999)
  await submit()
  expectError('#childcare_hourly_fee', 'no more than two decimal places')
  await enter('#childcare_hourly_fee', 9.99)
  await submit()
  expect(field('.wizard-review-grid').textContent).toContain('NZ$9.99/hour')
  await enter('#cash_assets', 100.05)
  await submit()
  expectError('#cash_assets', 'whole dollars')
  expect(calculate).not.toHaveBeenCalled()
  await enter('#cash_assets', 100)
  await submit()
  expect(calculate.mock.lastCall[0]).toMatchObject({
    childcare_hourly_fee: 9.99, hourly_wage: 25.01, partner_wages: 20029, weekly_rent: 450.05,
    cash_assets: 100, childcare_hours: [25.12],
  })
})

test('nobody aged 65 or over can continue, and the form says why', async () => {
  await render('partners')
  await submit()
  await submit()
  await enter('[aria-label="Adult 2 age"]', 65)
  await submit()
  expectError('[aria-label="Adult 2 age"]', "We can't model anyone aged 65 or over yet")
  await enter('[aria-label="Adult 2 age"]', 64.5)
  await submit()
  expectError('[aria-label="Adult 2 age"]', 'Enter a whole age from 18 to 64.')
  await enter('[aria-label="Adult 2 age"]', 64)
  await submit()
  expect(field('[role=progressbar]').getAttribute('aria-valuetext')).toBe('Dependents')
})

test.each([
  ['the youngest child is 14', 'example', 14, ['sole_parent_support'], 'when the youngest child turns 14'],
  ['the only child is a baby', 'example', 0, ['jobseeker_support', 'sole_parent_support'], 'changes when the baby is born'],
  ['a couple’s only child is a baby', 'partners', 0, ['jobseeker_support'], 'changes when the baby is born'],
])('a benefit we can’t model is dropped and explained when %s', async (_label, sample, age, benefits, reason) => {
  const { benefit } = await render(sample)
  expect(benefits).toContain(benefit)
  for (let i = 0; i < 3; i++) await submit()
  await enter('[aria-label="Dependent 1 age"]', age)
  await submit()
  expect(field('#benefit').value).toBe('none')
  expect([...host.querySelectorAll('#benefit option:disabled')].map(option => option.value)).toEqual(benefits)
  expect(description(field('#benefit'))).toContain(reason)
  await submit()
  expect(calculate.mock.lastCall[0]).toMatchObject({ child_ages: [age], benefit: 'none' })
  expect(hasCompleteRequiredInputs(calculate.mock.lastCall[0])).toBe(true)
})

test('each person’s fields sit in a group named after them', async () => {
  await render('partners')
  await submit()
  await submit()
  const groupName = selector => {
    const group = field(selector).closest('[role=group]')
    return group.getAttribute('aria-label') || document.getElementById(group.getAttribute('aria-labelledby')).textContent
  }
  expect(groupName('#hourly_wage')).toBe('Adult 1')
  expect(groupName('#partner_wages')).toBe('Adult 2 (partner)')
  await submit()
  expect(groupName('.dependent-card input')).toBe('Dependent 1')
})

test('only the review step says that Find cliffs sends the details', async () => {
  await render('single')
  const note = 'Pressing Find cliffs sends these details to PolicyEngine’s calculator.'
  for (let i = 0; i < 4; i++) {
    expect(host.textContent).not.toContain(note)
    await submit()
  }
  expect(description(field('[type=submit]'))).toContain(note)
})
