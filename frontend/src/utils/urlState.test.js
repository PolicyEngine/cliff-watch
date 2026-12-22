import assert from 'node:assert/strict'
import { test } from 'vitest'

import { decodeInputs, encodeInputs } from './urlState.js'

const unmarriedHousehold = {
  state: 'NC',
  zip: '27601',
  marital_status: 'UNMARRIED',
  people: [
    { kind: 'adult', age: 30, earned_income: 0 },
    { kind: 'child', age: 4, earned_income: 0 },
    { kind: 'child', age: 8, earned_income: 0 },
  ],
}

test('encodeInputs writes marital status for unmarried households', () => {
  const params = new URLSearchParams(encodeInputs(unmarriedHousehold))
  assert.equal(params.get('ms'), 'unmarried')
})

test('encodeInputs writes marital status for married households', () => {
  const params = new URLSearchParams(encodeInputs({
    ...unmarriedHousehold,
    marital_status: 'MARRIED',
  }))
  assert.equal(params.get('ms'), 'married')
})

test('share links round-trip with enough to auto-calculate', () => {
  const decoded = decodeInputs(`?${encodeInputs(unmarriedHousehold)}`)
  assert.equal(decoded.state, 'NC')
  assert.equal(decoded.zip, '27601')
  assert.equal(decoded.marital_status, 'UNMARRIED')
  assert.equal(decoded.people.length, 3)
  assert.ok(decoded.people.every((person) => Number.isFinite(person.age)))
})

test('legacy share links without ms default to unmarried when people are present', () => {
  // Links shared before ms=unmarried existed encoded nothing for single filers.
  const decoded = decodeInputs('?s=NC&zip=27601&p=30:a::0,4:c::0,8:c::0')
  assert.equal(decoded.marital_status, 'UNMARRIED')
})

test('legacy links without ms still decode married from filing status', () => {
  const decoded = decodeInputs('?s=NC&zip=27601&fs=JOINT&p=30:a::0,32:a::0')
  assert.equal(decoded.marital_status, 'MARRIED')
})

test('a custom choice of no programs stays empty in a shared link', () => {
  const custom = { ...unmarriedHousehold, programs_mode: 'custom' }
  assert.deepEqual(decodeInputs(encodeInputs({ ...custom, selected_programs: [] })).selected_programs, [])
  // Older links left the empty choice out, and still open as they did.
  assert.equal(decodeInputs(encodeInputs(custom)).selected_programs, undefined)
})

test('links without a household do not invent a marital status', () => {
  const decoded = decodeInputs('?s=NC')
  assert.equal(decoded.marital_status, undefined)
})

test('sharing retains dollar and cent amounts for wages and annual costs', () => {
  const inputs = decodeInputs('?s=GA&zip=30303&p=30:a::0,32:a::12345.67&rent=10800.48')
  const decoded = decodeInputs(encodeInputs(inputs))
  assert.equal(decoded.people[1].earned_income, 12345.67)
  assert.equal(decoded.rent_annual, 10800.48)
})
