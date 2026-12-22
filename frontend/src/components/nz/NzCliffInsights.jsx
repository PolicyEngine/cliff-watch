import { useMemo } from 'react'
import { formatNzd, formatNzdLossRate } from '../../utils/nzCurrency'
import {
  buildCliffReport,
  describeDrivers,
} from '../../utils/cliffReport'
import { MIN_NZ_FALL, largestGradualFall } from '../../utils/nzProfiles'

const MAX_ZONE_CARDS = 4

function CliffSummaryCard({ label, value, detail }) {
  return (
    <div className="cliff-summary-card">
      <span className="cliff-summary-label">{label}</span>
      <strong className="cliff-summary-value">{value}</strong>
      <span className="cliff-summary-detail">{detail}</span>
    </div>
  )
}

function NzCliffInsights({ data, stepAnnual, refinedStepAnnual, refinedZoneCount }) {
  const report = useMemo(() => buildCliffReport(data), [data])

  const highlightedZones = useMemo(() => (
    [...report.zones]
      .sort((left, right) => right.largestDropAnnual - left.largestDropAnnual)
      .slice(0, MAX_ZONE_CARDS)
  ), [report.zones])

  const minDrop = formatNzd(report.thresholds?.minDropAnnual || 0)
  const minDriver = formatNzd(report.thresholds?.minDriverLossAnnual || 0)
  const thresholdCopy = `net income falls by at least ${formatNzd(MIN_NZ_FALL)}/yr as wages rise, with either a net drop of at least ${minDrop}/yr or a single benefit loss driving that drop of at least ${minDriver}/yr`
  const hasRefinement = Boolean(refinedZoneCount && refinedStepAnnual)
  const exampleBandWidth = formatNzd(hasRefinement ? Math.ceil(refinedStepAnnual) : (stepAnnual || 500))
  const resolutionCopy = stepAnnual
    ? (hasRefinement
      ? `Sampled in ${formatNzd(stepAnnual)}/yr steps, refined to ≤${formatNzd(Math.ceil(refinedStepAnnual))}/yr around cliff zones.`
      : `Calculated in ${formatNzd(stepAnnual)}/year increments.`)
    : null

  const gradual = largestGradualFall(data, report.cliffs)
  const gradualCopy = gradual?.steps > 1
    ? ` The largest unbroken fall costs ${formatNzd(gradual.dropAnnual)} a year, as wages rise from ${formatNzd(gradual.startIncomeAnnual)} to ${formatNzd(gradual.endIncomeAnnual)}.`
    : ''

  if (report.cliffs.length === 0) {
    return (
      <div className="cliff-insights">
        <div className="cliff-insights-header">
          <div>
            <h4>Cliff report</h4>
            <p className="chart-subtitle">
              A cliff is reported only when {thresholdCopy}.
            </p>
            <p className="chart-subtitle">
              Cliff bands show the sampled wage and salary range where a loss appears. For example, a {exampleBandWidth}/yr band means the household still gets the higher amount at the lower value and gets less, or none, by the upper value.
            </p>
          </div>
          {resolutionCopy ? (
            <p className="chart-subtitle cliff-resolution-note">
              {resolutionCopy}
            </p>
          ) : null}
        </div>
        <div className="cliff-empty-panel">
          <strong>
            {report.hiddenCliffCount > 0 ? 'No cliff is large enough to report.' : 'No drops at the wages we checked.'}
          </strong>
          <p>
            {report.hiddenCliffCount > 0
              ? `Net income still falls at ${report.hiddenCliffCount} of the steps we checked, by less than ${minDrop} a year each time.${gradualCopy}`
              : 'Net income rises at every step we checked. It could still fall between steps.'}
          </p>
        </div>
      </div>
    )
  }

  const largestCliff = report.largestCliff
  const worstLossRateCliff = report.worstLossRateCliff
  const firstCliff = report.firstCliff
  const dominantDriver = report.dominantDrivers[0]
  const biggestDropDriver = largestCliff.material_cliff_drivers?.[0] || null
  const overview = `The first meaningful cliff band begins around ${formatNzd(firstCliff.startIncomeAnnual)}/yr in wages and salaries. The biggest single-step drop is ${formatNzd(largestCliff.dropAnnual)}/yr at ${formatNzd(largestCliff.endIncomeAnnual)}/yr, driven mostly by ${describeDrivers(largestCliff.material_cliff_drivers || report.dominantDrivers)}.`

  return (
    <div className="cliff-insights">
      <div className="cliff-insights-header">
        <div>
          <h4>Cliff report</h4>
          <p className="chart-subtitle">
            A cliff is reported only when {thresholdCopy}.
          </p>
          <p className="chart-subtitle">
            Cliff bands show the sampled wage and salary range where a loss appears. For example, a {exampleBandWidth}/yr band means the household still gets the higher amount at the lower value and gets less, or none, by the upper value.
          </p>
        </div>
        {resolutionCopy ? (
          <p className="chart-subtitle cliff-resolution-note">
            {resolutionCopy}
          </p>
        ) : null}
      </div>

      <p className="cliff-overview">
        {overview}
      </p>

      {report.hiddenCliffCount > 0 ? (
        <p className="cliff-threshold-note">
          This report leaves out {report.hiddenCliffCount} smaller {report.hiddenCliffCount === 1 ? 'fall' : 'falls'} in net income, each less than {minDrop} a year.{gradualCopy}
        </p>
      ) : null}

      <div className="cliff-summary-grid">
        <CliffSummaryCard
          label="First cliff band"
          value={`${formatNzd(firstCliff.startIncomeAnnual)}/yr`}
          detail={`Sharpest point at ${formatNzd(firstCliff.endIncomeAnnual)}/yr in wages and salaries`}
        />
        <CliffSummaryCard
          label="Largest single-step drop"
          value={`${formatNzd(largestCliff.dropAnnual)}/yr`}
          detail={`At ${formatNzd(largestCliff.endIncomeAnnual)}/yr in wages and salaries`}
        />
        <CliffSummaryCard
          label="Highest loss per NZ$1 earned"
          value={formatNzdLossRate(worstLossRateCliff.lossRate)}
          detail={`At roughly ${formatNzd(worstLossRateCliff.endIncomeAnnual)}/yr in wages and salaries`}
        />
        <CliffSummaryCard
          label="Largest recurring driver"
          value={dominantDriver?.label || 'Mixed losses'}
          detail={
            biggestDropDriver
              ? `${biggestDropDriver.label} drives ${formatNzd(Math.abs(biggestDropDriver.resource_effect_annual))}/yr of the biggest drop`
              : dominantDriver
                ? `${formatNzd(dominantDriver.totalImpactAnnual)}/yr across the reported cliffs`
                : `${report.zones.length} wage band${report.zones.length === 1 ? '' : 's'} to watch`
          }
        />
      </div>

      <div className="cliff-card-list">
        {highlightedZones.map((zone) => (
          <div
            key={zone.id}
            className={`cliff-card cliff-card--${zone.severity.tone}`}
          >
            <div className="cliff-card-topline">
              <span className={`cliff-severity cliff-severity--${zone.severity.tone}`}>
                {zone.severity.label}
              </span>
              {' '}
              <span className="cliff-card-count">
                {zone.cliffCount} {zone.cliffCount === 1 ? 'step' : 'steps'}
              </span>
            </div>

            <div className="cliff-card-header">
              <span className="cliff-card-income">
                {formatNzd(zone.startIncomeAnnual)} to {formatNzd(zone.endIncomeAnnual)}/yr in wages and salaries
              </span>
              {' '}
              <span className="cliff-card-drop">
                {formatNzd(zone.largestDropAnnual)}/yr largest drop
              </span>
            </div>

            <div className="cliff-card-grid">
              <div>
                <p className="cliff-card-copy">
                  In this wage band, net income moves from {formatNzd(zone.beforeResourcesAnnual)}/yr to {formatNzd(zone.afterResourcesAnnual)}/yr. The sharpest single-step loss is {formatNzd(zone.largestDropAnnual)}/yr, and the main driver is {zone.driverSummary}.
                </p>

                <div className="cliff-card-stats">
                  <div className="cliff-card-stat">
                    <span className="cliff-card-stat-label">Total losses in band</span>
                    {' '}
                    <strong className="cliff-card-stat-value">
                      {formatNzd(zone.totalDropAnnual)}/yr
                    </strong>
                  </div>
                  <div className="cliff-card-stat">
                    <span className="cliff-card-stat-label">Highest loss per NZ$1 earned</span>
                    {' '}
                    <strong className="cliff-card-stat-value">
                      {formatNzdLossRate(zone.worstLossRate)}
                    </strong>
                  </div>
                  <div className="cliff-card-stat">
                    <span className="cliff-card-stat-label">Biggest drop at</span>
                    {' '}
                    <strong className="cliff-card-stat-value">
                      {formatNzd(zone.highestRiskIncomeAnnual)}/yr in wages and salaries
                    </strong>
                  </div>
                  <div className="cliff-card-stat">
                    <span className="cliff-card-stat-label">Reported drops</span>
                    {' '}
                    <strong className="cliff-card-stat-value">
                      {zone.cliffCount} {zone.cliffCount === 1 ? 'step' : 'steps'}
                    </strong>
                  </div>
                  <div className="cliff-card-stat">
                    <span className="cliff-card-stat-label">Earnings to recover pre-cliff net</span>
                    {' '}
                    <strong className="cliff-card-stat-value">
                      {zone.recoveredWithinChart
                        ? `+${formatNzd(zone.recoveryGapAnnual)}/yr (at ${formatNzd(zone.recoveryIncomeAnnual)}/yr)`
                        : `More than ${formatNzd(zone.chartMaxIncomeAnnual)}/yr — does not recover in chart window`}
                    </strong>
                  </div>
                </div>
              </div>

              <div className="cliff-driver-panel">
                <h5>What is driving this cliff?</h5>
                {zone.dominantDrivers.length ? (
                  <div className="cliff-driver-list">
                    {zone.dominantDrivers.slice(0, 3).map((driver) => (
                      <div key={`${zone.id}-${driver.key}`} className="cliff-driver">
                        <span className="cliff-driver-label">
                          {driver.label}
                          {driver.occurrences > 1 ? ` (${driver.occurrences} hits)` : ''}
                        </span>
                        {' '}
                        <span className="cliff-driver-impact">
                          {formatNzd(driver.totalImpactAnnual)}/yr
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="cliff-card-copy">
                    No single dominant driver was identified for this zone.
                  </p>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export default NzCliffInsights
