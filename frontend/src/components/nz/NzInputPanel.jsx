import { useEffect, useRef, useState } from 'react'
import { WizardOptionCard, WizardProgress } from 'policyengine-household-wizard/primitives'
import CurrencyField from '../CurrencyField'
import { formatNzdAmount } from '../../utils/nzCurrency'
import {
  CHART_MAX, DEFAULT_MAX_PAY, JOBSEEKER_MESSAGE, MAX_ADULT_AGE, MAX_CASH_ASSETS, MAX_DEPENDENTS,
  MAX_HOURLY_WAGE,
  MAX_PARTNER_WAGES, MAX_WEEKLY_RENT,
  MIN_ADULT_AGE, MIN_MAX_PAY, SENIOR_MESSAGE, benefitProblem, blankInputs, jobseekerRestricted,
  monthlyFromWeekly, needsPartnerHours, weeklyFromMonthly,
} from '../../utils/nzHousehold'
import { AGE_FIVE_NOTE } from '../../utils/nzProfiles'
import { FORM_ACTION } from '../../utils/urlState'

const steps = ['Location', 'Partner', 'Adults', 'Dependents', 'Review']
const TWO_DECIMALS = 'with no more than two decimal places.'
const cents = value => Math.round(value * 100) / 100
const replaceAt = (list, index, value) => list.map((item, i) => i === index ? value : item)
const underFive = age => Number.isInteger(age) && age >= 0 && age < 5
const validAge = (age, min, max) => Number.isInteger(age) && age >= min && age <= max

// Call this only when people continue to the next step. While they type, a
// number they clear to retype must not erase another field.
function withoutUnused(draft) {
  const { child_ages: children, benefit } = draft
  const childcare_hours = draft.childcare_hours.map((hours, i) => underFive(children[i]) ? hours : 0)
  return {
    ...draft,
    childcare_hours,
    childcare_hourly_fee: childcare_hours.some(Boolean) ? draft.childcare_hourly_fee : 0,
    partner_hours: draft.partner_wages ? draft.partner_hours : 0,
    benefit: benefitProblem(draft, benefit) ? 'none' : benefit,
  }
}

// These choices advance the wizard immediately, like actions in a button group.
function StepChoice({ selected, ...props }) {
  return <WizardOptionCard {...props} role="button" aria-checked={undefined}
    aria-pressed={selected} selected={selected} />
}

function AgeField({ person, adult, value, onChange }) {
  const min = adult ? MIN_ADULT_AGE : 0
  const max = adult ? MAX_ADULT_AGE : 17
  const [checked, setChecked] = useState(false)
  const invalid = checked && !validAge(value, min, max)
  const id = person.replace(' ', '-') + '-age'
  return (
    <div>
      <label className="compact-field" htmlFor={id}>
        <span>Age</span>
        <input type="number" inputMode="numeric" id={id} aria-label={`${person} age`}
          required min={min} max={max} value={value}
          aria-invalid={invalid || undefined} aria-describedby={invalid ? `${id}-error` : undefined}
          onInvalid={() => setChecked(true)}
          onBlur={({ target }) => {
            if (!target.validity.valid && !target.validity.valueMissing) setChecked(true)
          }}
          onChange={({ target }) => {
            if (target.validity.valid) setChecked(false)
            onChange(target.value === '' ? '' : target.valueAsNumber)
          }} />
      </label>
      {invalid && <small id={`${id}-error`} className="form-field-error" role="alert">
        {adult && value >= max + 1 ? SENIOR_MESSAGE : `Enter a whole age from ${min} to ${max}.`}
      </small>}
    </div>
  )
}

function Dependents({ draft, change }) {
  const { child_ages: children, childcare_hours: hours } = draft
  const hasUnderFive = children.some(underFive)
  const hasFiveYearOld = children.includes(5)
  const requiredHours = needsPartnerHours(draft)
  const minHours = requiredHours ? 0.01 : 0
  const pendingFocus = useRef(null)
  // Each card belongs to one child, so an edit it can't accept leaves with them.
  const [keys, setKeys] = useState(() => children.map((_, i) => i))
  const nextKey = useRef(children.length)

  useEffect(() => {
    if (pendingFocus.current) {
      document.getElementById(pendingFocus.current)?.focus()
      pendingFocus.current = null
    }
  }, [children.length])

  function addChild() {
    if (children.length >= MAX_DEPENDENTS) return
    pendingFocus.current = `Dependent-${children.length + 1}-age`
    setKeys([...keys, nextKey.current++])
    change({ child_ages: [...children, ''], childcare_hours: [...hours, 0] })
  }

  function removeChild(index) {
    pendingFocus.current = children.length === 1 ? 'add-first-child' : 'add-child'
    setKeys(keys.filter((_, i) => i !== index))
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
              return (
                <div className="dependent-card" key={keys[i]} role="group" aria-label={name}>
                  <div className="adult-card-header">
                    <div className="adult-card-title">{name}</div>
                    <button type="button" className="member-chip-remove" aria-label={`Remove dependent ${i + 1}`}
                      onClick={() => removeChild(i)}>Remove</button>
                  </div>
                  <div className="person-card-fields person-card-fields--dependent">
                    <AgeField person={name} value={age} onChange={next => change({ child_ages: replaceAt(children, i, next) })} />
                    {underFive(age) && <CurrencyField id={`childcare_hours_${i}`} compact
                      label="Childcare you pay for" unit="hours/week" min={3} max={80} step={0.01} value={hours[i]}
                      describedBy="childcare-help"
                      errorMessage={`Enter 3 to 80 hours, ${TWO_DECIMALS} Leave this blank for none.`}
                      onChange={value => change({ childcare_hours: replaceAt(hours, i, value) })} />}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {draft.partner_wages > 0 && <CurrencyField id="partner_hours" label="Partner’s paid work" unit="hours/week"
        min={minHours} max={168} step={0.01} required={requiredHours} value={draft.partner_hours}
        help={requiredHours ? 'We use your partner’s fixed weekly hours for the childcare, tax credit and Jobseeker Support rules.' : 'Optional without children. If you leave this blank, we assume your partner works under 30 hours a week, which matters for Jobseeker Support.'}
        errorMessage={`Enter your partner’s weekly hours, from ${minHours} to 168, ${TWO_DECIMALS}`}
        onChange={value => change({ partner_hours: value })} />}
      {(hasUnderFive || hasFiveYearOld) && <p className="chart-note" id="childcare-help">
        {hasUnderFive && <>
          Leave out hours covered by 20 Hours ECE. Enter 3 to 80 hours, or leave blank for none.
          {' '}The law counts all hours in care towards the 3-hour minimum. This preview counts only paid hours.
          It leaves out children with fewer than 3 paid hours on top of 20 Hours ECE.
        </>}
        {hasUnderFive && hasFiveYearOld && ' '}
        {hasFiveYearOld && AGE_FIVE_NOTE}
      </p>}
      {hours.some((h, i) => h > 0 && underFive(children[i])) && (
        <CurrencyField id="childcare_hourly_fee" label="Childcare fee" unit="$/hour"
          min={0.01} max={200} step={0.01} required value={draft.childcare_hourly_fee}
          help="Enter the fee before the Childcare Subsidy. We use the same fee for each child."
          errorMessage={`Enter a childcare fee from $0.01 to $200 an hour, ${TWO_DECIMALS}`}
          onChange={value => change({ childcare_hourly_fee: value })} />
      )}
    </>
  )
}

function Review({ draft, change, goTo }) {
  const { adult_ages: adults, child_ages: children, partners, weekly_rent: rent } = draft
  const problems = {
    jobseeker_support: benefitProblem(draft, 'jobseeker_support'),
    ...(!partners && children.length > 0 && { sole_parent_support: benefitProblem(draft, 'sole_parent_support') }),
  }
  const reasons = [...new Set(Object.values(problems).filter(Boolean))].join(' ')
  const ages = (list, hours = []) => `${list.length === 1 ? 'Age' : 'Ages'} ${list.map((age, i) =>
    hours[i] > 0 ? `${age} (${hours[i]} paid childcare hours/week)` : age).join(', ')}`
  const summary = [
    `Accommodation Supplement area ${draft.area} · ${formatNzdAmount(rent)}/week rent`,
    partners ? `Couple · Partner earns ${formatNzdAmount(draft.partner_wages)}/year` : 'Single adult',
    `${ages(adults)} · Adult 1 earns ${formatNzdAmount(draft.hourly_wage)}/hour`,
    [
      children.length ? ages(children, draft.childcare_hours) : 'No dependents',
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
            aria-describedby={reasons ? 'benefit-help' : undefined}>
            <option value="none">None</option>
            <option value="jobseeker_support" disabled={Boolean(problems.jobseeker_support)}>Jobseeker Support</option>
            {'sole_parent_support' in problems && <option value="sole_parent_support"
              disabled={Boolean(problems.sole_parent_support)}>Sole Parent Support</option>}
          </select>
          {reasons && <small id="benefit-help">{reasons}</small>}
        </div>
      </div>
      <details className="advanced-panel">
        <summary className="advanced-summary">Advanced inputs</summary>
        <div className="advanced-grid">
          <div className="advanced-field-grid advanced-field-grid--two">
            <CurrencyField id="maxPay" label="Chart max wages for Adult 1" value={draft.maxPay}
              min={MIN_MAX_PAY} max={CHART_MAX} step={1}
              help={`If you leave this blank, the chart goes up to ${formatNzdAmount(DEFAULT_MAX_PAY)}.`}
              errorMessage="Enter a whole amount from $10,000 to $1,000,000."
              onChange={value => change({ maxPay: value || DEFAULT_MAX_PAY })} />
            <CurrencyField id="cash_assets" label="Household cash assets" unit="$" max={MAX_CASH_ASSETS} step={1}
              value={draft.cash_assets}
              help="Used for the Accommodation Supplement cash asset limit and asset income."
              errorMessage="Enter whole dollars, from $0 to $1,000,000,000."
              onChange={value => change({ cash_assets: value })} />
          </div>
        </div>
      </details>
    </>
  )
}

export default function NzInputPanel({ draft, onDraftChange, onCalculate, loading, returning, startOnReview = false }) {
  const [index, goTo] = useState(startOnReview ? 4 : 0)
  const [monthly, setMonthly] = useState(false)
  const [resetCount, setResetCount] = useState(0)
  const [partnerMissing, setPartnerMissing] = useState(false)
  const heading = useRef(null)
  const { adult_ages: adults, partners } = draft
  const last = index === steps.length - 1

  useEffect(() => {
    heading.current.focus()
    setPartnerMissing(false)
  }, [index, resetCount])

  const change = partial => onDraftChange({ ...draft, ...partial })

  function chooseAdults(two) {
    change({
      partners: two,
      adult_ages: two ? [adults[0], adults[1] ?? ''] : [adults[0]],
      partner_wages: two ? draft.partner_wages : 0,
    })
    goTo(2)
  }

  // The browser checks every field in the step before it submits. The partner
  // step has only buttons, so check that choice here.
  function submit(event) {
    event.preventDefault()
    if (index === 1 && partners === null) {
      setPartnerMissing(true)
      document.getElementById('single-adult').focus()
    } else if (!last) {
      const next = withoutUnused(draft)
      // Any change to the draft clears the chart, so skip it if nothing was dropped.
      if (JSON.stringify(next) !== JSON.stringify(draft)) onDraftChange(next)
      goTo(index + 1)
    } else if (!loading) onCalculate(draft)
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
      <form action={FORM_ACTION} key={resetCount} onSubmit={submit} onInput={event => {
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
            {index === 0 && !resetCount && !startOnReview && !returning &&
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
              step={0.01} max={monthly ? MAX_WEEKLY_RENT * 52 / 12 : MAX_WEEKLY_RENT}
              value={monthly ? monthlyFromWeekly(draft.weekly_rent) : cents(draft.weekly_rent)}
              onChange={n => change({ weekly_rent: monthly ? weeklyFromMonthly(n) : n })}
              help="Used for the Accommodation Supplement. If you pay board, we can’t model it yet, because Work and Income counts only part of it."
              errorMessage={`Enter rent from zero to $100,000 a week or its monthly equivalent, ${TWO_DECIMALS}`} />
          </div>}
          {index === 1 && <div className="wizard-option-grid" role="group" aria-label="Partner"
            aria-describedby={partnerMissing ? 'partner-error' : undefined}>
            <StepChoice id="single-adult" selected={partners === false} title="Single adult"
              description="One adult. The chart shows how their wages change." onSelect={() => chooseAdults(false)} />
            <StepChoice selected={partners === true} title="Couple"
              description="Adds a partner. Their pay and hours stay fixed." onSelect={() => chooseAdults(true)} />
          </div>}
          {partnerMissing && <small id="partner-error" className="form-field-error" role="alert">
            Choose single adult or couple to continue.
          </small>}
          {index === 2 && <div className="adult-card-grid">
            {adults.map((age, i) => <div key={i} className="adult-card" role="group" aria-labelledby={`adult-${i + 1}-title`}>
              <div className="adult-card-title" id={`adult-${i + 1}-title`}>Adult {i + 1}{i ? ' (partner)' : ''}</div>
              <div className="person-card-fields">
                <AgeField adult person={`Adult ${i + 1}`} value={age}
                  onChange={next => change({ adult_ages: replaceAt(adults, i, next) })} />
                {i ? <CurrencyField id="partner_wages" label="Wages" compact step={1} max={MAX_PARTNER_WAGES} value={draft.partner_wages}
                  errorMessage="Enter whole dollars, from $0 to $1,000,000." onChange={value => change({ partner_wages: value })} />
                  : <CurrencyField id="hourly_wage" label="Hourly wage" unit="$/hour" compact min={0.01} max={MAX_HOURLY_WAGE} step={0.01} required
                    errorMessage={`Enter an hourly wage from $0.01 to $1,000, ${TWO_DECIMALS}`} value={draft.hourly_wage}
                    onChange={value => change({ hourly_wage: value })} />}
              </div>
            </div>)}
            {jobseekerRestricted(draft) && <p className="chart-note" role="status">{JOBSEEKER_MESSAGE}</p>}
          </div>}
          {index === 3 && <Dependents draft={draft} change={change} />}
          {last && <Review draft={draft} change={change} goTo={goTo} />}
        </section>
        {last && <p className="nz-send-note" id="send-note">
          Pressing Find cliffs sends these details to PolicyEngine’s calculator.
        </p>}
        <div className="form-actions">
          <button type="button" className="reset-btn" onClick={() => {
            onDraftChange(blankInputs())
            setResetCount(count => count + 1)
            setMonthly(false)
            goTo(0)
          }}>Reset</button>
          <button type="button" className="reset-btn" onClick={() => goTo(index - 1)} disabled={!index}>Back</button>
          <button type="submit" className="calculate-btn" disabled={last && loading}
            aria-describedby={last ? 'send-note' : undefined}>
            {last ? loading ? 'Calculating…' : 'Find cliffs' : 'Continue'}
          </button>
        </div>
      </form>
    </section>
  )
}
