import { useState } from 'react'
import NzBenefitChart from './NzBenefitChart'
import NzCliffInsights from './NzCliffInsights'
import { formatNzd, formatNzdAmount } from '../../utils/nzCurrency'
import { AGE_FIVE_NOTE, NZ_METADATA } from '../../utils/nzProfiles'

function copyTextFallback(text) {
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '-9999px'
  textarea.style.left = '-9999px'
  document.body.appendChild(textarea)
  textarea.select()

  try {
    if (!document.execCommand('copy')) {
      throw new Error('Copy command was not accepted.')
    }
  } finally {
    document.body.removeChild(textarea)
  }
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return
    }
  } catch (err) {
    console.warn('Clipboard API write failed; trying fallback copy.', err)
  }

  copyTextFallback(text)
}

function NzShareButton({ shareUrl, custom }) {
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)

  const handleClick = async () => {
    try {
      await copyTextToClipboard(shareUrl)
      setCopied(true)
      setCopyFailed(false)
      setTimeout(() => setCopied(false), 1800)
    } catch (err) {
      console.error('Clipboard write failed', err)
      setCopyFailed(true)
      setCopied(false)
      setTimeout(() => setCopyFailed(false), 1800)
    }
  }

  return (
    <div className="share-link-control">
      <button
        type="button"
        className="share-link-btn"
        aria-describedby={custom ? 'nz-share-privacy' : undefined}
        onClick={handleClick}
        title="Copy a link that opens this New Zealand household profile"
      >
        {copied ? 'Link copied' : copyFailed ? 'Copy failed' : 'Copy share link'}
      </button>
      {custom && <small id="nz-share-privacy">Anyone with the link can see your household details. Opening it sends them to PolicyEngine’s calculator.</small>}
      {copyFailed ? (
        <input
          className="share-link-fallback"
          type="text"
          readOnly
          value={shareUrl}
          aria-label="Share link"
          onFocus={(event) => event.target.select()}
        />
      ) : null}
    </div>
  )
}

function formatCount(count, singular, plural) {
  return `${count} ${count === 1 ? singular : plural}`
}

function nzHouseholdSummaryLine(profile) {
  const { summary } = profile
  return [
    summary.area_label,
    formatCount(summary.adults, 'adult', 'adults'),
    formatCount(summary.children, 'dependent', 'dependents'),
    `Rent ${formatNzdAmount(summary.weekly_rent)}/wk`,
    summary.childcare_hours_total > 0
      ? `Childcare ${summary.childcare_hours_total}h/wk @ ${formatNzdAmount(summary.childcare_hourly_fee)}/h`
      : null,
    summary.partner_wages > 0
      ? `Partner ${formatNzdAmount(summary.partner_wages)}/yr${summary.partner_hours ? ` (${summary.partner_hours}h/wk)` : ''}`
      : null,
    summary.benefit_label,
  ].filter(Boolean).join(' · ')
}

function NzChartNotes({ profile }) {
  return (
    <details className="chart-note">
      <summary>Where these numbers come from (TY2026–27 methodology &amp; exclusions)</summary>
      <p>
        Annual New Zealand dollars (NZ$). Net income is wages and salaries plus benefits and refundable tax credits, less household costs (rent and childcare fees before the subsidy), income tax, and the ACC earners’ levy.
      </p>
      <p>
        <strong>Covered programs (rules as at {NZ_METADATA.rules_as_of}, tax year {NZ_METADATA.tax_year_label}):</strong>{' '}
        Income Tax, ACC Earners’ Levy, Independent Earner Tax Credit (IETC), Working for Families (Family Tax Credit, In-Work Tax Credit, Minimum Family Tax Credit, Best Start Tax Credit), Jobseeker Support, Sole Parent Support, Accommodation Supplement, Winter Energy Payment, MSD Childcare Subsidy (Schedule 2, Axiom <code>rulespec-nz</code> commit <code>{NZ_METADATA.rulespec_commit.slice(0, 8)}</code>), and FamilyBoost. All non-Childcare-Subsidy rules are computed with PolicyEngine NZ (commit <code>{NZ_METADATA.model_commit}</code>).
      </p>
      <p>
        <strong>Excluded from this preview:</strong>{' '}
        Student Loan repayments, KiwiSaver contributions, Temporary Additional Support, Disability Allowance, 20 Hours ECE, Supported Living Payment, Community Services Card, OSCAR Subsidy, income-related rent, board, and NZ Super.
      </p>
      <p>
        Jobseeker Support and Sole Parent Support are shown after tax. Income tax leaves out the tax MSD pays on them. For profiles starting on a main benefit, the curve assumes the household moves off the main benefit once doing so yields higher net income (for example, when coming off Sole Parent Support unlocks the In-Work Tax Credit and Minimum Family Tax Credit). Jobseeker Support also ends when a person works 30 hours a week or more, even if net income falls. For a couple, this applies only when both partners work 30 hours or more.
      </p>
      <p>
        For a sole parent on a main benefit who pays for childcare, we assume Work and Income ignores up to NZ$20 a week of the pay that goes on fees the Childcare Subsidy doesn’t cover (Social Security Act 2018, Schedule 4). Work and Income decides whether to do this.
      </p>
      <p>
        Hours rise with pay at Adult 1’s hourly wage ({formatNzdAmount(profile.household.hourly_wage)}/h). We divide annual pay by 52 and by this wage for the hours tests. For family credits, children are assumed born on 1 October in the year implied by their age; for an infant aged 0 on 31 March 2027, we count 26 weeks of that child’s fees, Childcare Subsidy, and FamilyBoost (October–March), and count the child for the Accommodation Supplement for the same half of the year.
      </p>
      <p>
        <strong>What we assume:</strong>{' '}
        The children live with the household all year, or from birth for a baby. Nobody receives child support or paid parental leave, and the home isn’t public housing. The household takes every Working for Families payment it qualifies for, even when it would be better off going without and keeping the Independent Earner Tax Credit (up to NZ$520 a year for each adult). We count weekly income in whole dollars when we reduce a benefit, as Work and Income does in its published examples for other payments. Work and Income also rounds the rent threshold for the Accommodation Supplement, which we don’t do, so some amounts here are NZ$1 a week low.
      </p>
      <p>
        <strong>Hours of Childcare Subsidy:</strong>{' '}
        For couples, we count the working hours of the parent who works fewer hours, as Work and Income’s staff guide does; if the other parent is the child’s main caregiver, the law may allow more. We round weekly hours up to a whole hour, as Work and Income can. We don’t count lunch breaks or travel to childcare, which it also pays for. When a parent works under 9 hours a week, we still count up to 9 hours for each child, because the staff manual sets no work condition for them; the law may pay only for the hours worked. A child in 20 Hours ECE usually can’t get those 9 hours.
      </p>
      <p>
        The In-Work Tax Credit includes a temporary extra NZ$50 a week, which we count for the whole year. The extra ends on 31 March 2027, or earlier if the price of 91 petrol stays below NZ$3 a litre for four weeks in a row.
      </p>
      <p>
        Under Schedule 2 of the Social Security Regulations 2018, the weekly pre-tax income limits for the Childcare Subsidy are NZ$1,131, NZ$2,060, NZ$2,232, and NZ$2,404 for one child; NZ$1,301, NZ$2,370, NZ$2,557, and NZ$2,748 for two; and NZ$1,457, NZ$2,644, NZ$2,868, and NZ$3,091 for three or more. The hourly rate starts at NZ$6.72 and steps down to NZ$5.36, NZ$3.75, NZ$2.09, and zero at those limits, capped at the hourly fee.
      </p>
      <p>
        At most childcare cliffs, FamilyBoost refunds 40% of the higher out-of-pocket fees (subject to the quarterly cap and income limits), so the net drop is smaller than the Childcare Subsidy cut shown as its driver. Paid childcare hours entered exclude hours covered by 20 Hours ECE (regulation 23). {AGE_FIVE_NOTE}
      </p>
    </details>
  )
}

export default function NzResults({ profile, seriesData, shareUrl }) {
  return (
    <section className="results-panel">
      <div className="charts-grid">
        <div className="chart-container full-width">
          <div className="chart-header-row">
            <h3>{profile.title}</h3>
            <NzShareButton key={shareUrl} shareUrl={shareUrl} custom={!profile.id} />
          </div>
          <p className="chart-subtitle">
            {nzHouseholdSummaryLine(profile)}
          </p>
          <p className="chart-subtitle">
            Calculated through {formatNzd(seriesData.max_earned_income)}/year in {formatNzd(seriesData.step_annual)}/year wage and salary steps
            {seriesData.refined_zone_count
              ? `, refined to gaps of at most ${formatNzd(Math.ceil(seriesData.refined_step_annual))}/year around ${seriesData.refined_zone_count} cliff ${seriesData.refined_zone_count === 1 ? 'zone' : 'zones'}`
              : ''}
            .
          </p>

          <NzChartNotes profile={profile} />

          <NzBenefitChart
            data={seriesData.data}
            metadata={NZ_METADATA}
          />

          <NzCliffInsights
            data={seriesData.data}
            stepAnnual={seriesData.step_annual}
            refinedStepAnnual={seriesData.refined_step_annual}
            refinedZoneCount={seriesData.refinement_failed_zone_count ? 0 : seriesData.refined_zone_count}
          />
        </div>
      </div>
    </section>
  )
}
