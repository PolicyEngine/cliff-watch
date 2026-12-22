import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  benefitProblem,
  blankInputs,
  decodeNzHousehold,
  encodeNzHousehold,
  hasCompleteRequiredInputs,
  inputsFromProfile,
  isNzHouseholdHash,
} from './nzHousehold.js'
import { NZ_PROFILES, getNzProfile } from './nzProfiles.js'

function roundTrip(inputs) {
  const url = new URL(encodeNzHousehold(inputs), 'https://example.org/cliffwatch/nz/')
  expect(url.search).toBe('')
  expect(isNzHouseholdHash(url.hash)).toBe(true)
  expect(decodeNzHousehold(url.hash)).toEqual(inputs)
}

test.each(NZ_PROFILES)('editing $id restores the sample and Adult 1’s wage range', profile => {
  const inputs = inputsFromProfile(profile)
  expect(inputs).toEqual({
    ...profile.household,
    partners: profile.household.adult_ages.length === 2,
    maxPay: 120_000,
  })
  roundTrip(inputs)
})

test('shared households preserve ages, ordered childcare hours, cents and fractional rent', () => {
  const hundredths = (min, max) => fc.integer({ min, max }).map(n => n / 100)
  const child = fc.record({
    age: fc.integer({ min: 0, max: 17 }),
    hours: fc.oneof(fc.constant(0), hundredths(300, 8000)),
  })
  const household = fc.record({
    adult_ages: fc.array(fc.integer({ min: 18, max: 64 }), { minLength: 1, maxLength: 2 }),
    children: fc.array(child, { maxLength: 6 }),
    hourly_wage: hundredths(1, 100_000),
    weekly_rent: fc.oneof(hundredths(0, 10_000_000), hundredths(0, 43_333_333).map(monthly => monthly * 12 / 52)),
    area: fc.integer({ min: 1, max: 4 }),
    cash_assets: fc.integer({ min: 0, max: 1_000_000_000 }),
    partner_wages: fc.integer({ min: 0, max: 1_000_000 }),
    partner_hours: hundredths(1, 16_800),
    fee: hundredths(1, 20_000),
    maxPay: fc.integer({ min: 10_000, max: 1_000_000 }),
  })
  fc.assert(fc.property(household, ({ children, fee, ...inputs }) => {
    const partners = inputs.adult_ages.length === 2
    const hours = children.map(child => child.age < 5 ? child.hours : 0)
    roundTrip({
      ...inputs,
      partners,
      partner_wages: partners ? inputs.partner_wages : 0,
      partner_hours: partners && inputs.partner_wages ? inputs.partner_hours : 0,
      child_ages: children.map(child => child.age),
      childcare_hours: hours,
      childcare_hourly_fee: hours.some(Boolean) ? fee : 0,
      benefit: 'none',
    })
  }))
})

const couple = inputsFromProfile(getNzProfile('partners'))
const fragment = encodeNzHousehold(couple)

test('drafts and inconsistent ages, hours or benefit choices cannot be shared', () => {
  expect(encodeNzHousehold(blankInputs())).toBe('')
  expect(hasCompleteRequiredInputs({ ...couple, partners: false })).toBe(false)
  expect(hasCompleteRequiredInputs({ ...couple, partners: 'true' })).toBe(false)
  expect(hasCompleteRequiredInputs({
    ...couple, child_ages: Array(7).fill(2), childcare_hours: Array(7).fill(3),
  })).toBe(false)
  const single = inputsFromProfile(getNzProfile('single'))
  expect(hasCompleteRequiredInputs({ ...single, benefit: 'sole_parent_support' })).toBe(false)
  expect(hasCompleteRequiredInputs({ ...single, childcare_hourly_fee: 9 })).toBe(false)
})

// The same limits as test_input_precision in the service's tests.
test.each([
  ['partner_wages', [23_999, 1_000_000], [23_999.99, 1_000_001]],
  ['cash_assets', [8100, 1_000_000_000], [8100.01, 1_000_000_001]],
  ['hourly_wage', [23.37, 1000], [23.371, 1000.01]],
  ['partner_hours', [19.8, 0.01], [19.80001]],
  ['childcare_hours', [[10.25], [20.1]], [[10.000000001]]],
  ['childcare_hourly_fee', [6.82], [6.825]],
])('%s takes only figures the service accepts', (field, good, bad) => {
  for (const value of good) expect(hasCompleteRequiredInputs({ ...couple, [field]: value }), String(value)).toBe(true)
  for (const value of bad) expect(hasCompleteRequiredInputs({ ...couple, [field]: value }), String(value)).toBe(false)
})

test('a sole parent must be 20 or over to choose Sole Parent Support, as in the service', () => {
  const problem = age => benefitProblem({ partners: false, adult_ages: [age], child_ages: [3] }, 'sole_parent_support')
  for (const age of [18, 19]) expect(problem(age)).toContain('aged 20 or over')
  for (const age of [20, 64]) expect(problem(age)).toBeNull()
})

// The same families as test_birth_that_changes_the_benefit in the service's tests.
test.each([
  ['sole_parent_support', false, [0, 13], true],
  ['sole_parent_support', false, [0, 14], false],
  ['jobseeker_support', false, [0, 14], false],
  ['jobseeker_support', true, [0, 14], true],
  ['jobseeker_support', true, [0], false],
  ['none', false, [0, 14], true],
])('%s with partners %s and children %s can be modelled: %s', (benefit, partners, children, allowed) => {
  const problem = benefitProblem({ partners, adult_ages: partners ? [40, 40] : [40], child_ages: children }, benefit)
  if (allowed) expect(problem).toBeNull()
  else expect(problem).toContain('changes when the baby is born')
})

test('a family at the supported limits can be shared', () => {
  roundTrip({
    ...couple, adult_ages: [20, 64], child_ages: [0, 2, 4, 5, 8, 17],
    childcare_hours: [3, 80, 20.5, 0, 0, 0], childcare_hourly_fee: 200,
    partner_hours: 168, weekly_rent: 100_000, maxPay: 1_000_000,
  })
})

test('only complete household fragments are restored', () => {
  expect(isNzHouseholdHash('#household=bad')).toBe(true)
  for (const hash of ['', '#chart', '?profile=single', `?${fragment.slice(1)}`,
    `${fragment}&area=1`, `${fragment}&extra=1`]) {
    expect(decodeNzHousehold(hash)).toBeNull()
  }
  for (const key of new URLSearchParams(fragment.slice(1)).keys()) {
    const params = new URLSearchParams(fragment.slice(1))
    params.delete(key)
    expect(decodeNzHousehold(`#${params}`)).toBeNull()
  }
})

test.each(['.', ',', ')', ';', ').', '”.', '"', '>', ' '])('opens a link pasted with "%s" after it', end => {
  const { hash } = new URL(`https://example.org/cliffwatch/nz/${fragment}${end}x`)
  expect(decodeNzHousehold(hash.slice(0, -1))).toEqual(couple)
})

test('a link with anything cut off its end never opens', () => {
  // A cut chart maximum, such as 12000 for 120000, can still be a valid number.
  for (let length = 0; length < fragment.length; length++) {
    expect(decodeNzHousehold(fragment.slice(0, length)), String(length)).toBeNull()
  }
})

test('a cut or escaped link is still a household link, so its address gets cleaned', () => {
  for (const hash of [fragment.slice(0, -12), fragment.replaceAll('=', '%3D').replaceAll('&', '%26')]) {
    expect(isNzHouseholdHash(hash)).toBe(true)
    expect(decodeNzHousehold(hash)).toBeNull()
  }
  expect(isNzHouseholdHash('#households')).toBe(false)
})

test.each([
  ['household', '2'], ['adults', '30,'], ['adults', '18,25'], ['adults', '35,19'],
  ['adults', '17,30'], ['adults', '30,65'], ['adults', '30,32,34'], ['adults', '30.5,31'],
  ['adults', '30'], ['children', '18'], ['children', '-1'], ['children', '2.5'],
  ['children', '5'], ['children', '4,1'], ['care', ''], ['care', '0'], ['care', '2.99'],
  ['care', '80.1'], ['care', 'NaN'], ['fee', '0'], ['fee', '200.01'],
  ['benefit', 'sole_parent_support'], ['benefit', 'unknown'], ['partner', '0'],
  ['partner', '-20'], ['hours', '0'], ['hours', '0.001'], ['hours', '168.01'], ['area', '1.5'], ['area', '5'],
  ['wage', '0.001'], ['rent', '450.005'], ['rent', '207.7315'], ['wage', '25.001'], ['fee', '9.999'], ['partner', '20000.001'], ['assets', '0.005'], ['children', '0'], ['wage', 'Infinity'], ['rent', '100000.01'], ['rent', ''],
  ['assets', '-1'], ['assets', '0x10'], ['max', '9999'], ['max', '1000001'], ['max', '20000.5'], ['max', '20000x'],
])('rejects a link with %s set to "%s"', (key, value) => {
  const params = new URLSearchParams(fragment.slice(1))
  params.set(key, value)
  expect(decodeNzHousehold(`#${params}`)).toBeNull()
})
