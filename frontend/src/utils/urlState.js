const LEGACY_PERSON_PATTERN = /^(\d+)([ac])(p)?$/i

const PERSON_FLAG_KEYS = {
  p: 'is_pregnant',
  d: 'is_disabled',
  b: 'is_blind',
  s: 'is_full_time_student',
  x: 'is_incapable_of_self_care',
}

const NUMERIC_FIELDS = [
  ['cc', 'childcare_expenses'],
  ['rent', 'rent_annual'],
  ['util', 'utility_expense_annual'],
  ['food', 'food_expense_annual'],
  ['trans', 'transportation_expense_annual'],
  ['hp', 'health_insurance_premium_annual'],
  ['tech', 'technology_expense_annual'],
  ['debt', 'debt_payment_annual'],
  ['edu', 'education_expense_annual'],
  ['oe', 'other_expense_annual'],
  ['se', 'self_employment_income_annual'],
  ['cs', 'child_support_annual'],
  ['int', 'taxable_interest_income_annual'],
  ['div', 'dividend_income_annual'],
  ['ri', 'rental_income_annual'],
  ['ui', 'unemployment_compensation_annual'],
  ['pen', 'pension_income_annual'],
  ['gpen', 'public_pension_income_annual'],
  ['ss', 'social_security_annual'],
  ['mi', 'miscellaneous_income_annual'],
  ['assets', 'liquid_assets'],
  ['max', 'chart_max_earned_income'],
]

const parseNonnegative = (value) => {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : null
}

function encodePerson(person) {
  if (person.age === '' || person.age === null || person.age === undefined) {
    return null
  }
  const age = Number(person.age)
  if (!Number.isFinite(age) || age < 0 || age > 120) {
    return null
  }
  const kind = person.kind === 'adult' ? 'a' : 'c'
  const flags = Object.entries(PERSON_FLAG_KEYS)
    .filter(([, field]) => Boolean(person[field]))
    .map(([flag]) => flag)
    .join('')
  return [
    Math.round(age),
    kind,
    flags,
    Number(person.earned_income) || 0,
  ].join(':')
}

function decodePerson(token) {
  const value = token.trim()
  if (value.includes(':')) {
    const [age, kind, flags = '', earnedIncome] = value.split(':')
    const person = {
      age: parseInt(age, 10),
      kind: kind?.toLowerCase() === 'a' ? 'adult' : 'child',
      is_pregnant: false,
      is_disabled: false,
      is_blind: false,
      is_full_time_student: false,
      is_incapable_of_self_care: false,
      earned_income: parseNonnegative(earnedIncome) || 0,
    }
    if (!Number.isFinite(person.age)) return null
    flags.split('').forEach((flag) => {
      const field = PERSON_FLAG_KEYS[flag]
      if (field) person[field] = true
    })
    return person
  }

  const match = value.match(LEGACY_PERSON_PATTERN)
  if (!match) return null
  return {
    age: parseInt(match[1], 10),
    kind: match[2].toLowerCase() === 'a' ? 'adult' : 'child',
    is_pregnant: Boolean(match[3]),
  }
}

export function encodeInputs(inputs, sample) {
  if (!inputs) return ''
  const params = new URLSearchParams()

  if (inputs.state) {
    params.set('s', inputs.state)
  }

  if (inputs.county) {
    params.set('county', inputs.county)
  }

  if (inputs.zip) {
    params.set('zip', inputs.zip)
  }

  if (inputs.marital_status === 'MARRIED') {
    params.set('ms', 'married')
  } else if (inputs.marital_status === 'UNMARRIED') {
    params.set('ms', 'unmarried')
  }

  const people = (inputs.people || []).map(encodePerson).filter(Boolean)
  if (people.length) {
    params.set('p', people.join(','))
  }

  if (inputs.programs_mode && inputs.programs_mode !== 'all') {
    params.set('pm', inputs.programs_mode)
  }

  // A link with no sp opens with every program chosen, so an empty choice needs one.
  if (inputs.programs_mode === 'custom' && inputs.selected_programs) {
    params.set('sp', inputs.selected_programs.join(','))
  }

  if (inputs.has_employer_health_insurance) {
    params.set('esi', '1')
  }

  NUMERIC_FIELDS.forEach(([param, field]) => {
    const value = Number(inputs[field]) || 0
    if (value > 0) {
      params.set(param, String(value))
    }
  })

  const query = params.toString()
  if (sample?.originalQuery === query) params.set('sample', sample.marker)
  return params.toString()
}

export function decodeInputs(search) {
  if (!search) return null
  const params = new URLSearchParams(search.replace(/^\?/, ''))
  if (![...params.keys()].length) return null

  const decoded = {}

  if (params.has('s')) {
    decoded.state = params.get('s').toUpperCase()
  }

  if (params.has('county')) {
    decoded.county = params.get('county')
  }

  if (params.has('zip')) {
    decoded.zip = params.get('zip')
  }

  if (params.has('fs')) {
    decoded.filing_status = params.get('fs')
    if (['JOINT', 'SEPARATE'].includes(decoded.filing_status)) {
      decoded.marital_status = 'MARRIED'
    }
  }

  if (params.has('ms')) {
    const maritalStatus = params.get('ms').toLowerCase()
    if (['m', 'married'].includes(maritalStatus)) {
      decoded.marital_status = 'MARRIED'
    }
    if (['u', 'unmarried'].includes(maritalStatus)) {
      decoded.marital_status = 'UNMARRIED'
    }
  }

  if (params.has('p')) {
    const people = params.get('p').split(',').map(decodePerson).filter(Boolean)
    if (people.length) decoded.people = people
  }

  // Share links minted before ms=unmarried existed encoded nothing for single
  // filers; default them so the link still auto-calculates.
  if (!decoded.marital_status && decoded.people?.length) {
    decoded.marital_status = 'UNMARRIED'
  }

  if (params.has('pm')) {
    decoded.programs_mode = params.get('pm')
  }

  if (params.has('sp')) {
    decoded.selected_programs = params.get('sp').split(',').filter(Boolean)
  }

  if (params.has('esi')) {
    decoded.has_employer_health_insurance = params.get('esi') === '1'
  }

  NUMERIC_FIELDS.forEach(([param, field]) => {
    if (!params.has(param)) return
    const value = parseNonnegative(params.get(param))
    if (value === null) return
    if (field === 'chart_max_earned_income' && value < 10000) return
    decoded[field] = value
  })

  return Object.keys(decoded).length ? decoded : null
}

// The household goes after the # in the address. Browsers never send that part to
// a server or to the next page. The ? part, where older links keep the household,
// goes to both, and Google Analytics records it. Analytics can still read the
// whole address when someone comes Back to a page the browser kept in memory, so
// test that before turning Analytics on here.

// Every form needs this as its action. Analytics also records where a form goes,
// and a form with no action goes to the full address, # part included.
export const FORM_ACTION = process.env.NEXT_PUBLIC_BASE_PATH || '/'

export const HOUSEHOLD_PARAMS = [
  's', 'county', 'zip', 'fs', 'ms', 'p', 'pm', 'sp', 'esi',
  ...NUMERIC_FIELDS.map(([param]) => param),
]

// Moves an older link's household after the #. The campaign tags listed here
// stay, because Analytics needs them. The page runs this as an inline script
// before Analytics loads, so it can't use anything outside itself.
export function moveHouseholdOutOfQuery(householdParams) {
  const { search, pathname, hash } = window.location
  const campaign = new URLSearchParams()
  const household = new URLSearchParams()
  // Older links could start with ??, and URLSearchParams takes off only one.
  new URLSearchParams(search.replace(/^\?+/, '')).forEach((value, key) => {
    const kept = /^(utm_.*|gclid|gbraid|wbraid|dclid|fbclid|msclkid|_gl)$/.test(key) ? campaign : household
    kept.append(key, value)
  })
  if (!household.toString()) return
  // A newer link already has its household after the #. Anything else in the
  // query, such as a newsletter's own tag, must not replace it. A plain anchor
  // such as #zip has no value, so it isn't a household.
  const current = new URLSearchParams(hash.slice(1))
  const moved = householdParams.some(param => current.get(param)) ? hash : `#${household}`
  const query = campaign.toString()
  // Analytics can wrap history.replaceState, which would show it the old address.
  window.History.prototype.replaceState.call(
    window.history, window.history.state, '', `${pathname}${query && `?${query}`}${moved}`)
}

// What this page last read from the address after the #, or wrote there.
let ownParams = ''

export function readHouseholdParams() {
  ownParams = window.location.hash.slice(1)
  return ownParams
}

// Whether someone has just opened another household link in this tab.
export function householdLinkOpened() {
  const params = window.location.hash.slice(1)
  const current = new URLSearchParams(params)
  return params !== ownParams && HOUSEHOLD_PARAMS.some(param => current.get(param))
}

export function buildShareUrl(inputs, sample) {
  const encoded = encodeInputs(inputs, sample)
  const { origin, pathname } = window.location
  return encoded ? `${origin}${pathname}#${encoded}` : `${origin}${pathname}`
}

export function syncUrlToInputs(inputs, sample) {
  // A late update must not replace a link that the page is about to load.
  if (typeof window === 'undefined' || householdLinkOpened()) return
  const encoded = encodeInputs(inputs, sample)
  const { pathname, search, hash } = window.location
  if (encoded === hash.slice(1)) return
  // Next's own replaceState writes the address again a few milliseconds later,
  // which would undo a link opened in between.
  window.History.prototype.replaceState.call(
    window.history, window.history.state, '', pathname + search + (encoded && `#${encoded}`))
  readHouseholdParams()
}
