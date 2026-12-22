import { useEffect, useRef, useState } from 'react'
import { WizardOptionCard, WizardProgress } from 'policyengine-household-wizard/primitives'
import CurrencyField from '../CurrencyField'
import { formatNzdAmount } from '../../utils/nzCurrency'
import {
  CHART_MAX, DEFAULT_MAX_PAY, JOBSEEKER_MESSAGE, MAX_DEPENDENTS, MAX_WEEKLY_RENT, MIN_MAX_PAY,
  blankInputs, hasCompleteRequiredInputs, jobseekerRestricted, needsPartnerHours,
} from '../../utils/nzHousehold'
import { AGE_FIVE_NOTE } from '../../utils/nzProfiles'

const steps = ['Location', 'Partner', 'Adults', 'Dependents', 'Review']
const cents = value => Math.round(value * 100) / 100
const replaceAt = (list, index, value) => list.map((item, i) => i === index ? value : item)
const underFive = age => Number.isInteger(age) && age >= 0 && age < 5
const validAge = (age, min, max) => Number.isInteger(age) && age >= min && age <= max

// These choices advance the wizard immediately, like actions in a button group.
function StepChoice({ selected, ...props }) {
  return <WizardOptionCard {...props} role="button" aria-checked={undefined}
    aria-pressed={selected} selected={selected} />
}

function AgeField({ person, adult, value, onChange }) {
  const min = adult ? 18 : 0
  const max = adult ? 120 : 17
  const invalid = value !== '' && !validAge(value, min, max)
  const id = person.replace(' ', '-') + '-age'
  return (
    <label className="compact-field" htmlFor={id}>
      <span>Age</span>
      <input type="number" inputMode="numeric" id={id} aria-label={`${person} age`}
        required min={min} max={max} value={value}
        aria-invalid={invalid || undefined} aria-describedby={invalid ? `${id}-error` : undefined}
        onChange={({ target }) => onChange(target.value === '' ? '' : target.valueAsNumber)} />
      {invalid && <small id={`${id}-error`} className="form-field-error">
        Enter a whole age from {min} to {max}.
      </small>}
    </label>
  )
}

function Dependents({ draft, change }) {
  const { child_ages: children, childcare_hours: hours, partner_hours: partnerHours } = draft
  const hasUnderFive = children.some(underFive)
  const hasFiveYearOld = children.includes(5)
  const requiredHours = needsPartnerHours(draft)
  const minHours = requiredHours ? 0.01 : 0
  const invalidHours = partnerHours < minHours || partnerHours > 168
  const pendingFocus = useRef(null)

  useEffect(() => {
    if (pendingFocus.current) {
      document.getElementById(pendingFocus.current)?.focus()
      pendingFocus.current = null
    }
  }, [children.length])

  function addChild() {
    if (children.length >= MAX_DEPENDENTS) return
    pendingFocus.current = `Dependent-${children.length + 1}-age`
    change({ child_ages: [...children, ''], childcare_hours: [...hours, 0] })
  }

  function removeChild(index) {
    pendingFocus.current = children.length === 1 ? 'add-first-child' : 'add-child'
    change({
      child_ages: children.filter((_, i) => i !== index),
      childcare_hours: hours.filter((_, i) => i !== index),
    })
  }

  return (
    <>
      {children.length === 0 ? (
        <div className="wizard-option-grid" role="group" aria-label="Dependents">
          <StepChoice type="submit"
            title="No dependents" description="Continue with adults only." />
          <StepChoice id="add-first-child" title="Add a dependent"
            description="Enter age and any paid childcare hours." onSelect={addChild} />
        </div>
      ) : (
        <div className="member-subsection">
          <div className="member-subsection-header">
            <div>
              <div className="member-subsection-title">Dependents</div>
              <div className="member-subsection-copy">{children.length} of {MAX_DEPENDENTS}</div>
            </div>
            <button type="button" id="add-child" className="member-add-btn"
              disabled={children.length >= MAX_DEPENDENTS} onClick={addChild}>Add dependent</button>
          </div>
          <div className="dependent-card-grid">
            {children.map((age, i) => {
              const name = `Dependent ${i + 1}`
              const invalid = hours[i] !== 0 && (hours[i] < 3 || hours[i] > 80)
              return (
                <div className="dependent-card" key={i}>
                  <div className="adult-card-header">
                    <div className="adult-card-title">{name}</div>
                    <button type="button" className="member-chip-remove" aria-label={`Remove dependent ${i + 1}`}
                      onClick={() => removeChild(i)}>Remove</button>
                  </div>
                  <div className="person-card-fields person-card-fields--dependent">
                    <AgeField person={name} value={age} onChange={next => change({
                      child_ages: replaceAt(children, i, next),
                      childcare_hours: validAge(next, 5, 17) ? replaceAt(hours, i, 0) : hours,
                    })} />
                    {underFive(age) && <label className="compact-field">
                      <span>Childcare hours you pay for each week</span>
                      <input type="number" inputMode="decimal" id={`childcare_hours_${i}`}
                        aria-label={`${name} childcare hours you pay for each week`}
                        aria-describedby="childcare-help" aria-invalid={invalid || undefined}
                        min={hours[i] > 0 ? 3 : 0} max="80" step="any" value={hours[i] || ''} placeholder="0"
                        onChange={e => change({ childcare_hours: replaceAt(hours, i, Number(e.target.value)) })} />
                    </label>}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {draft.partner_wages > 0 && <div className="form-group">
        <label htmlFor="partner_hours">Partner's fixed hours per week</label>
        <input type="number" inputMode="decimal" id="partner_hours" step="any"
          min={minHours} max="168" required={requiredHours}
          value={partnerHours || ''} aria-describedby="partner-hours-help" aria-invalid={invalidHours || undefined}
          onChange={e => change({ partner_hours: Number(e.target.value) })} />
        <small id="partner-hours-help">
          {requiredHours ? 'Enter your partner’s weekly hours for the childcare and tax credit rules.' : 'Optional without children.'}
          {' '}Enter {minHours} to 168 hours.
        </small>
      </div>}
      {(hasUnderFive || hasFiveYearOld) && <p className="chart-note" id="childcare-help">
        {hasUnderFive && <>
          Leave out hours covered by 20 Hours ECE. Enter 3 to 80 hours, or leave blank for none.
          {' '}The law counts all hours in care towards the 3-hour minimum. This preview counts only paid hours.
          It leaves out children with fewer than 3 paid hours on top of 20 Hours ECE.
        </>}
        {hasUnderFive && hasFiveYearOld && ' '}
        {hasFiveYearOld && AGE_FIVE_NOTE}
      </p>}
      {hours.some(h => h > 0) && (
        <CurrencyField id="childcare_hourly_fee" label="Childcare fee" unit="$/hour"
          min={0.01} max={200} required value={draft.childcare_hourly_fee}
          help="Enter the fee before the Childcare Subsidy. We use the same fee for each child."
          errorMessage="Enter a childcare fee from $0.01 to $200 an hour."
          onChange={value => change({ childcare_hourly_fee: value })} />
      )}
    </>
  )
}

function Review({ draft, change, goTo }) {
  const { adult_ages: adults, child_ages: children, partners, weekly_rent: rent } = draft
  const restricted = jobseekerRestricted(draft)
  const ages = list => `${list.length === 1 ? 'Age' : 'Ages'} ${list.join(', ')}`
  const summary = [
    `Accommodation Supplement area ${draft.area} · ${formatNzdAmount(rent)}/week rent`,
    partners ? `Couple · Partner earns ${formatNzdAmount(draft.partner_wages)}/year` : 'Single adult',
    `${ages(adults)} · Adult 1 earns ${formatNzdAmount(draft.hourly_wage)}/hour`,
    [
      children.length ? ages(children) : 'No dependents',
      draft.childcare_hourly_fee > 0 && `Childcare at ${formatNzdAmount(draft.childcare_hourly_fee)}/hour`,
      draft.partner_hours > 0 && `Partner works ${draft.partner_hours} hours/week`,
    ].filter(Boolean).join(' · '),
  ]
  return (
    <>
      <div className="wizard-review-grid">
        {summary.map((label, i) => (
          <button type="button" className="wizard-review-item" key={steps[i]} onClick={() => goTo(i)}>
            <span>{steps[i]}</span><strong>{label}</strong>
          </button>
        ))}
      </div>
      <div className="form-grid">
        <div className="form-group">
          <label htmlFor="benefit">Adult 1’s current main benefit from Work and Income</label>
          <select id="benefit" value={draft.benefit} onChange={e => change({ benefit: e.target.value })}
            aria-describedby={restricted ? 'jobseeker-help' : undefined}>
            <option value="none">None</option>
            <option value="jobseeker_support" disabled={restricted}>Jobseeker Support</option>
            {!partners && children.length > 0 && <option value="sole_parent_support">Sole Parent Support</option>}
          </select>
          {restricted && <small id="jobseeker-help">{JOBSEEKER_MESSAGE}</small>}
        </div>
      </div>
      <details className="advanced-panel">
        <summary className="advanced-summary">Advanced inputs</summary>
        <div className="advanced-grid">
          <div className="advanced-field-grid advanced-field-grid--two">
            <CurrencyField id="maxPay" label="Chart max wages for Adult 1" value={draft.maxPay}
              min={MIN_MAX_PAY} max={CHART_MAX} step={1}
              errorMessage="Enter a whole amount from $10,000 to $1,000,000."
              onChange={value => change({ maxPay: value || DEFAULT_MAX_PAY })} />
            <CurrencyField id="cash_assets" label="Household cash assets" unit="$" value={draft.cash_assets}
              help="Used for the Accommodation Supplement cash asset limit and asset income."
              errorMessage="Enter zero or a positive amount."
              onChange={value => change({ cash_assets: value })} />
          </div>
        </div>
      </details>
    </>
  )
}

export default function NzInputPanel({ draft, onDraftChange, onCalculate, loading, startOnReview = false }) {
  const [index, goTo] = useState(startOnReview ? 4 : 0)
  const [monthly, setMonthly] = useState(false)
  const [resetCount, setResetCount] = useState(0)
  const heading = useRef(null)
  const { adult_ages: adults, child_ages: children, partners } = draft
  const last = index === steps.length - 1
  const complete = [
    Boolean(draft.area),
    typeof partners === 'boolean',
    adults.every(age => validAge(age, 18, 120)) && draft.hourly_wage >= 0.01,
    children.every(age => validAge(age, 0, 17))
      && (!needsPartnerHours(draft) || (draft.partner_hours >= 0.01 && draft.partner_hours <= 168))
      && (!draft.childcare_hours.some(Boolean) || draft.childcare_hourly_fee > 0),
    hasCompleteRequiredInputs(draft),
  ][index]

  useEffect(() => {
    heading.current.focus()
  }, [index, resetCount])

  function change(partial) {
    const next = { ...draft, ...partial }
    if (!next.partner_wages || (children.length && !next.child_ages.length)) next.partner_hours = 0
    if (!next.childcare_hours.some(Boolean)) next.childcare_hourly_fee = 0
    if (next.benefit === 'sole_parent_support' && (next.partners || !next.child_ages.length)) next.benefit = 'none'
    if (next.benefit === 'jobseeker_support' && jobseekerRestricted(next)) next.benefit = 'none'
    onDraftChange(next)
  }

  function chooseAdults(two) {
    change({
      partners: two,
      adult_ages: two ? [adults[0], adults[1] ?? ''] : [adults[0]],
      partner_wages: two ? draft.partner_wages : 0,
    })
    goTo(2)
  }

  function submit(event) {
    event.preventDefault()
    if (!complete) return
    if (!last) goTo(index + 1)
    else if (!loading) onCalculate(draft)
  }

  const [title, hint] = [
    ['Where does the household live?', "Choose the household's Accommodation Supplement area and enter the rent it pays. The area matters only when rent is entered."],
    ['Single adult or a couple?', 'We use this to decide whether to include a partner for benefit and tax credit rules. Other adults in the home are left out.'],
    ['Who are the adults?', 'Enter ages at 31 March 2027. The chart varies Adult 1’s pay and keeps any partner’s pay fixed. Hours rise with pay at Adult 1’s hourly wage.'],
    ['Any dependents?', 'Enter ages at 31 March 2027. Add children whose benefits and tax credits should be included.'],
    ['Review and calculate', 'Select a detail to edit it. Check the main benefit before you calculate.'],
  ][index]

  return (
    <section className="input-panel nz-household" id="nz-household" aria-labelledby="nz-household-title">
      <h2 id="nz-household-title">Household information</h2>
      <WizardProgress totalSteps={steps.length} currentStepIndex={index}
        currentStepLabel={steps[index]} aria-label="Household setup progress" />
      <form key={resetCount} action={window.location.pathname} onSubmit={submit} onInput={event => {
        // CurrencyField keeps incomplete edits in the browser. They still
        // invalidate the previous calculation.
        if (!event.target.validity.valid) onDraftChange(draft)
      }} onInvalidCapture={event => {
        const details = event.target.closest('details')
        if (details) details.open = true
      }}>
        <section className="wizard-step">
          <div className="wizard-step-heading">
            <h3 ref={heading} tabIndex={-1}>{title}</h3>
            {index === 0 && !resetCount && !startOnReview &&
              <p>We filled in the sample you chose. Select Reset to start with a blank form.</p>}
            <p>{hint}</p>
          </div>
          {index === 0 && <div className="form-grid form-grid--single">
            <div className="form-group">
              <label htmlFor="area">Accommodation Supplement area</label>
              <select id="area" value={draft.area} required aria-describedby="area-help"
                onChange={e => change({ area: Number(e.target.value) })}>
                <option value="" disabled>Choose an area</option>
                {[1, 2, 3, 4].map(n => <option key={n} value={n}>Area {n}</option>)}
              </select>
              <small id="area-help">
                Area 1 includes Auckland, Queenstown and Tauranga. Area 2 includes Wellington, Christchurch and Hamilton.
                {' '}Area 3 includes Dunedin, Palmerston North and Rotorua. Area 4 covers everywhere else, including Invercargill and Whanganui.
              </small>
            </div>
            <div className="form-group">
              <label htmlFor="expense-period">Enter rent</label>
              <select id="expense-period" value={monthly ? 'month' : 'week'} onChange={e => setMonthly(e.target.value === 'month')}>
                <option value="week">Per week</option>
                <option value="month">Per month</option>
              </select>
            </div>
            <CurrencyField id="weekly_rent" label="Household rent" unit={monthly ? '$/month' : '$/week'}
              max={monthly ? MAX_WEEKLY_RENT * 52 / 12 : MAX_WEEKLY_RENT}
              value={cents(monthly ? draft.weekly_rent * 52 / 12 : draft.weekly_rent)}
              onChange={n => change({ weekly_rent: monthly ? n * 12 / 52 : n })}
              help="Rent or board you pay. Used for the Accommodation Supplement."
              errorMessage="Enter rent from zero to $100,000 a week or its monthly equivalent." />
          </div>}
          {index === 1 && <div className="wizard-option-grid" role="group" aria-label="Partner">
            <StepChoice selected={partners === false} title="Single adult"
              description="One adult. The chart shows how their wages change." onSelect={() => chooseAdults(false)} />
            <StepChoice selected={partners === true} title="Couple"
              description="Adds a partner. Their pay and hours stay fixed." onSelect={() => chooseAdults(true)} />
          </div>}
          {index === 2 && <div className="adult-card-grid">
            {adults.map((age, i) => <div key={i} className="adult-card">
              <div className="adult-card-title">Adult {i + 1}{i ? ' (partner)' : ''}</div>
              <div className="person-card-fields">
                <AgeField adult person={`Adult ${i + 1}`} value={age}
                  onChange={next => change({ adult_ages: replaceAt(adults, i, next) })} />
                {i ? <CurrencyField id="partner_wages" label="Wages" compact value={draft.partner_wages}
                  errorMessage="Enter zero or a positive amount." onChange={value => change({ partner_wages: value })} />
                  : <CurrencyField id="hourly_wage" label="Hourly wage" unit="$/hour" compact min={0.01} required
                    errorMessage="Enter an hourly wage of at least $0.01." value={draft.hourly_wage}
                    onChange={value => change({ hourly_wage: value })} />}
              </div>
            </div>)}
            {jobseekerRestricted(draft) && <p className="chart-note" role="status">{JOBSEEKER_MESSAGE}</p>}
          </div>}
          {index === 3 && <Dependents draft={draft} change={change} />}
          {last && <Review draft={draft} change={change} goTo={goTo} />}
        </section>
        <div className="form-actions">
          <button type="button" className="reset-btn" onClick={() => {
            onDraftChange(blankInputs())
            setResetCount(count => count + 1)
            setMonthly(false)
            goTo(0)
          }}>Reset</button>
          <button type="button" className="reset-btn" onClick={() => goTo(index - 1)} disabled={!index}>Back</button>
          <button type="submit" className="calculate-btn" disabled={!complete || (last && loading)}
            title={!complete ? 'Complete this step to continue.' : undefined}>
            {last ? loading ? 'Calculating…' : 'Find cliffs' : 'Continue'}
          </button>
        </div>
      </form>
    </section>
  )
}
