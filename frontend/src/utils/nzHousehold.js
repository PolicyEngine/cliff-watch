export const MAX_DEPENDENTS = 6
export const MAX_WEEKLY_RENT = 100_000
export const DEFAULT_MAX_PAY = 120_000
export const MIN_MAX_PAY = 10_000
export const CHART_MAX = 1_000_000
export const MAX_PARTNER_WAGES = 1_000_000
export const MAX_HOURLY_WAGE = 1_000
export const MAX_CASH_ASSETS = 1_000_000_000
export const MIN_ADULT_AGE = 18
export const MAX_ADULT_AGE = 64
export const SENIOR_MESSAGE = "We can't model anyone aged 65 or over yet, because we don't include NZ Super."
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

// Why this household can't choose a benefit, or null if it can. The service
// refuses the same households.
export function benefitProblem(inputs, benefit) {
  const { child_ages: children, partners } = inputs
  if (benefit === 'none') return null
  if (benefit === 'jobseeker_support' && jobseekerRestricted(inputs)) return JOBSEEKER_MESSAGE
  if (benefit === 'sole_parent_support') {
    if (partners || !children.length) return 'Sole Parent Support is for single parents.'
    if ([18, 19].includes(inputs.adult_ages[0])) return 'Sole Parent Support is only for people aged 20 or over.'
    if (Math.min(...children) >= 14) return 'Sole Parent Support ends when the youngest child turns 14.'
  }
  // A first child changes a couple's rate. A baby changes which benefit a single
  // parent gets, unless they already have a child under 14.
  const older = children.filter(age => age > 0)
  return children.includes(0) && (!older.length || (!partners && Math.min(...older) >= 14))
    ? "We can't model a main benefit yet for this family, because the benefit changes when the baby is born."
    : null
}

export const needsPartnerHours = inputs => inputs.partners && inputs.child_ages.length > 0 && inputs.partner_wages > 0

const inRange = (n, min, max = Infinity) => Number.isFinite(n) && n >= min && n <= max
// The form shows cents, so an amount with more decimals would look different from
// the one we send. Weekly rent can have more only if it came from a monthly amount
// in cents. We keep those decimals so the form can show the same monthly amount.
const cents = n => Math.round(n * 100) / 100
const inCents = n => cents(n) === n
export const weeklyFromMonthly = monthly => monthly * 12 / 52
export const monthlyFromWeekly = weekly => cents(weekly * 52 / 12)
const isWeeklyRent = n => inCents(n) || weeklyFromMonthly(monthlyFromWeekly(n)) === n
const integerInRange = (n, min, max) => Number.isInteger(n) && inRange(n, min, max)

// Form submissions and shared households must pass the same checks.
export function hasCompleteRequiredInputs(inputs) {
  if (!inputs) return false
  const { adult_ages: adults, child_ages: children, childcare_hours: hours,
    childcare_hourly_fee: fee, partner_wages, partner_hours, benefit, partners } = inputs
  if (!Array.isArray(adults) || !Array.isArray(children) || !Array.isArray(hours)) return false
  if (typeof partners !== 'boolean' || adults.length !== (partners ? 2 : 1)
      || !adults.every(age => integerInRange(age, MIN_ADULT_AGE, MAX_ADULT_AGE))
      || children.length > MAX_DEPENDENTS
      || !children.every(age => integerInRange(age, 0, 17))) return false
  if (!integerInRange(inputs.area, 1, 4)
      || !integerInRange(inputs.maxPay, MIN_MAX_PAY, CHART_MAX)
      || !inRange(inputs.hourly_wage, 0.01, MAX_HOURLY_WAGE)
      // The service refuses finer figures, which could round across a threshold.
      || ![inputs.hourly_wage, fee, partner_hours, ...hours].every(inCents)
      || ![inputs.cash_assets, partner_wages].every(Number.isInteger)
      || !inRange(inputs.weekly_rent, 0, MAX_WEEKLY_RENT) || !isWeeklyRent(inputs.weekly_rent)
      || !inRange(inputs.cash_assets, 0, MAX_CASH_ASSETS)) return false
  if (!['none', 'jobseeker_support', 'sole_parent_support'].includes(benefit)
      || benefitProblem(inputs, benefit)) return false
  if (!inRange(partner_wages, 0, MAX_PARTNER_WAGES) || !inRange(partner_hours, 0, 168)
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

// Keeps household links out of the address, in window.nzHouseholdLink instead.
// The page runs this as an inline script, before Google Analytics loads. Its
// listeners come first, so when someone opens a link on a page that is already
// open, no other script finds the household in the address or in an event.
// It becomes that script's text, so it can't use anything outside itself.
export function guardNzHouseholdLinks() {
  const holdsHousehold = url => /#household(=|%3D)/i.test(url)
  const announce = hash => {
    window.nzHouseholdLink = hash
    window.dispatchEvent(new Event('nzhouseholdlink'))
  }
  // Analytics can wrap history.replaceState, which would show it the old address.
  const cleanAddress = () => window.History.prototype.replaceState.call(
    window.history, window.history.state, '', window.location.pathname + window.location.search)

  if (holdsHousehold(window.location.hash)) {
    window.nzHouseholdLink = window.location.hash
    cleanAddress()
  }
  if (window.nzHouseholdGuard) return
  window.nzHouseholdGuard = true

  // Newer browsers can stop the link before it reaches the address.
  window.navigation?.addEventListener('navigate', event => {
    if (!holdsHousehold(event.destination.url)) return
    event.stopImmediatePropagation()
    if (!event.hashChange || !event.cancelable) return
    event.preventDefault()
    announce(new URL(event.destination.url).hash)
  }, true)
  const take = event => {
    const { hash } = window.location
    if (!holdsHousehold(hash) && !holdsHousehold(event.oldURL) && !holdsHousehold(event.newURL)) return
    event.stopImmediatePropagation()
    if (!holdsHousehold(hash)) return
    cleanAddress()
    announce(hash)
  }
  window.addEventListener('popstate', take, true)
  window.addEventListener('hashchange', take, true)
}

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
  // Shows that nothing was cut off. A shorter number could still be a valid one.
  params.set('end', '1')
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
  if (params.get('household') !== '1' || [...params].length !== 6 + NUMERIC_FIELDS.length) return null
  // Ignore punctuation pasted after the link.
  if (params.get('end')?.replace(/\W+$/, '') !== '1') return null
  const adults = readList(params.get('adults'))
  const inputs = {
    adult_ages: adults,
    partners: adults?.length === 2,
    child_ages: readList(params.get('children')),
    childcare_hours: readList(params.get('care')),
    benefit: params.get('benefit'),
  }
  for (const [param, field] of NUMERIC_FIELDS) inputs[field] = readNumber(params.get(param))
  return hasCompleteRequiredInputs(inputs) ? inputs : null
}
