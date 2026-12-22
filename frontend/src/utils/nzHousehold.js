export const MAX_DEPENDENTS = 6
export const MAX_WEEKLY_RENT = 100_000
export const DEFAULT_MAX_PAY = 120_000
export const MIN_MAX_PAY = 10_000
export const CHART_MAX = 1_000_000
export const JOBSEEKER_MESSAGE = "We can't model Jobseeker Support for people aged 18 or 19 yet, because it now depends on their parents' income."

export function blankInputs() {
  return {
    area: '', adult_ages: [''], partners: null, child_ages: [],
    childcare_hours: [], childcare_hourly_fee: 0, benefit: 'none',
    hourly_wage: 0, partner_wages: 0, partner_hours: 0,
    weekly_rent: 0, cash_assets: 0, maxPay: DEFAULT_MAX_PAY,
  }
}

export function inputsFromProfile({ household, max_earned_income }) {
  return {
    ...household,
    partners: household.adult_ages.length === 2,
    // The profile shows household wages. The request varies Adult 1's wages.
    maxPay: max_earned_income - household.partner_wages,
  }
}

export const jobseekerRestricted = inputs => inputs.adult_ages.some(age => age === 18 || age === 19)
export const needsPartnerHours = inputs => inputs.partners && inputs.child_ages.length > 0 && inputs.partner_wages > 0

const inRange = (n, min, max = Infinity) => Number.isFinite(n) && n >= min && n <= max
const integerInRange = (n, min, max) => Number.isInteger(n) && inRange(n, min, max)

// Form submissions and shared households must pass the same checks.
export function hasCompleteRequiredInputs(inputs) {
  if (!inputs) return false
  const { adult_ages: adults, child_ages: children, childcare_hours: hours,
    childcare_hourly_fee: fee, partner_wages, partner_hours, benefit, partners } = inputs
  if (!Array.isArray(adults) || !Array.isArray(children) || !Array.isArray(hours)) return false
  if (typeof partners !== 'boolean' || adults.length !== (partners ? 2 : 1)
      || !adults.every(age => integerInRange(age, 18, 120))
      || children.length > MAX_DEPENDENTS
      || !children.every(age => integerInRange(age, 0, 17))) return false
  if (!integerInRange(inputs.area, 1, 4)
      || !integerInRange(inputs.maxPay, MIN_MAX_PAY, CHART_MAX)
      || !inRange(inputs.hourly_wage, 0.01)
      || !inRange(inputs.weekly_rent, 0, MAX_WEEKLY_RENT)
      || !inRange(inputs.cash_assets, 0)) return false
  if (!['none', 'jobseeker_support', 'sole_parent_support'].includes(benefit)
      || (benefit === 'jobseeker_support' && jobseekerRestricted(inputs))
      || (benefit === 'sole_parent_support' && (partners || !children.length))) return false
  if (!inRange(partner_wages, 0) || !inRange(partner_hours, 0, 168)
      || (!partners && partner_wages) || (!partner_wages && partner_hours)
      || (needsPartnerHours(inputs) && partner_hours < 0.01)) return false
  if (hours.length !== children.length || !hours.every((h, i) =>
    h === 0 || (children[i] < 5 && inRange(h, 3, 80)))) return false
  return hours.some(Boolean) ? inRange(fee, 0.01, 200) : fee === 0
}

const NUMERIC_FIELDS = [
  ['wage', 'hourly_wage'],
  ['rent', 'weekly_rent'],
  ['area', 'area'],
  ['assets', 'cash_assets'],
  ['partner', 'partner_wages'],
  ['hours', 'partner_hours'],
  ['fee', 'childcare_hourly_fee'],
  ['max', 'maxPay'],
]

// Some apps escape the whole fragment. Those links can't open, but they still
// hold household details that must leave the address.
export const isNzHouseholdHash = hash => typeof hash === 'string' && /^#household(=|%3D)/i.test(hash)

// Runs before the page's own scripts. Until those load, Google Analytics could
// otherwise read a household from the address when someone leaves and comes back.
export const TAKE_NZ_HOUSEHOLD_LINK = `if (/^#household(=|%3D)/i.test(location.hash)) {
  window.nzHouseholdLink = location.hash;
  history.replaceState(null, '', location.pathname + location.search);
}`

export function encodeNzHousehold(inputs) {
  if (!hasCompleteRequiredInputs(inputs)) return ''
  const params = new URLSearchParams({
    household: '1',
    adults: inputs.adult_ages.join(','),
    children: inputs.child_ages.join(','),
    care: inputs.childcare_hours.join(','),
    benefit: inputs.benefit,
  })
  for (const [param, field] of NUMERIC_FIELDS) params.set(param, String(inputs[field]))
  return `#${params}`
}

// Only accept the number format we write. Missing and empty values must not
// turn into zero, which is a valid age, rent or number of childcare hours.
function readNumber(raw) {
  const value = Number(raw)
  return String(value) === raw ? value : NaN
}

const readList = raw => raw === '' ? [] : raw?.split(',').map(readNumber)

export function decodeNzHousehold(hash) {
  if (!isNzHouseholdHash(hash) || hash.length > 16_384) return null
  const params = new URLSearchParams(hash.slice(1))
  // All fields are required, including zeroes. Reject duplicates and extras.
  if (params.get('household') !== '1' || [...params].length !== 5 + NUMERIC_FIELDS.length) return null
  const adults = readList(params.get('adults'))
  const inputs = {
    adult_ages: adults,
    partners: adults?.length === 2,
    child_ages: readList(params.get('children')),
    childcare_hours: readList(params.get('care')),
    benefit: params.get('benefit'),
  }
  for (const [param, field] of NUMERIC_FIELDS) inputs[field] = readNumber(params.get(param))
  // Our links end with the chart maximum. Ignore punctuation pasted after it.
  inputs.maxPay = readNumber(params.get('max')?.replace(/\W+$/, ''))
  return hasCompleteRequiredInputs(inputs) ? inputs : null
}
