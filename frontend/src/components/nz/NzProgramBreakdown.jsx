import { useEffect, useMemo, useState } from 'react'
import { formatNzd } from '../../utils/nzCurrency'
import { buildCliffReport } from '../../utils/cliffReport'

function NzProgramBreakdown({ data, metadata, profile }) {
  const report = useMemo(() => buildCliffReport(data), [data])
  const defaultIncome = useMemo(() => {
    if (!data?.length) return 0
    if (report.firstCliff) return report.firstCliff.startIncomeAnnual
    const target = data[Math.floor(data.length / 4)]
    return target?.earned_income ?? data[0].earned_income
  }, [data, report.firstCliff])

  const [selectedIncome, setSelectedIncome] = useState(defaultIncome)

  useEffect(() => {
    setSelectedIncome(defaultIncome)
  }, [defaultIncome, profile?.id])

  const point = useMemo(() => (
    data?.find((item) => item.earned_income === selectedIncome) || data?.[0] || null
  ), [data, selectedIncome])

  const supportPrograms = useMemo(
    () => (metadata?.programs || []).filter((program) => !program.deduction),
    [metadata],
  )
  const deductionPrograms = useMemo(
    () => (metadata?.programs || []).filter((program) => program.deduction),
    [metadata],
  )

  if (!point) return null

  const supportRows = supportPrograms
    .map((program) => ({
      ...program,
      annual: Number(point[program.key] || 0),
    }))
    .sort((left, right) => right.annual - left.annual)

  const totalSupport = supportRows.reduce((sum, item) => sum + item.annual, 0)
  const deductionRows = deductionPrograms.map((program) => ({
    ...program,
    annual: Number(point[program.key] || 0),
  }))
  const costRows = (metadata?.household_costs || []).map((cost) => ({
    ...cost,
    annual: Number(point.household_costs?.[cost.key] || 0),
  }))
  const hasComparison = profile?.household?.benefit && profile.household.benefit !== 'none'
    && point.without_benefit?.net_resources !== undefined

  return (
    <details className="chart-note nz-breakdown-disclosure">
      <summary>Inspect program breakdown by wage level</summary>
      <div className="nz-breakdown-body">
        <div className="nz-breakdown-controls">
          <label className="nz-breakdown-select-label" htmlFor="nz-breakdown-wage-select">
            Sampled annual household wages
          </label>
          <select
            id="nz-breakdown-wage-select"
            className="nz-breakdown-select"
            value={point.earned_income}
            onChange={(event) => setSelectedIncome(Number(event.target.value))}
          >
            {data.map((item) => (
              <option key={item.earned_income} value={item.earned_income}>
                {formatNzd(item.earned_income)}/yr
              </option>
            ))}
          </select>
          {report.zones.length > 0 && (
            <div className="nz-breakdown-jumps" aria-label="Jump to cliff points">
              {report.zones.slice(0, 4).map((zone) => (
                <div key={zone.id} className="nz-breakdown-jump-pair">
                  <button
                    type="button"
                    className={`nz-jump-btn ${point.earned_income === zone.startIncomeAnnual ? 'active' : ''}`}
                    onClick={() => setSelectedIncome(zone.startIncomeAnnual)}
                  >
                    Before {formatNzd(zone.startIncomeAnnual)}
                  </button>
                  <button
                    type="button"
                    className={`nz-jump-btn ${point.earned_income === zone.endIncomeAnnual ? 'active' : ''}`}
                    onClick={() => setSelectedIncome(zone.endIncomeAnnual)}
                  >
                    After {formatNzd(zone.endIncomeAnnual)}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="nz-breakdown-table">
          <div className="breakdown-row total">
            <span className="breakdown-label">Annual household wages and salaries</span>
            <span className="breakdown-value">{formatNzd(point.earned_income, 2)}/yr</span>
          </div>

          <div className="breakdown-divider" />

          {supportRows.map((program) => (
            <div key={program.key} className="breakdown-row">
              <div>
                <div className="breakdown-label">{program.label}</div>
                <div className="program-description">{program.description}</div>
              </div>
              <div className={`breakdown-value ${program.annual > 0 ? 'positive' : ''}`}>
                {formatNzd(program.annual, 2)}/yr
              </div>
            </div>
          ))}

          <div className="breakdown-divider" />
          <div className="breakdown-row total">
            <span className="breakdown-label">Total benefits + refundable tax credits</span>
            <span className="breakdown-value positive">{formatNzd(totalSupport, 2)}/yr</span>
          </div>

          <div className="breakdown-divider" />

          {deductionRows.map((program) => (
            <div key={program.key} className="breakdown-row">
              <div>
                <div className="breakdown-label">{program.label}</div>
                <div className="program-description">{program.description}</div>
              </div>
              <div className={`breakdown-value ${program.annual > 0 ? 'negative' : ''}`}>
                {program.annual > 0 ? `−${formatNzd(program.annual, 2)}/yr` : `${formatNzd(0, 2)}/yr`}
              </div>
            </div>
          ))}

          {costRows.map((cost) => (
            <div key={cost.key} className="breakdown-row">
              <div>
                <div className="breakdown-label">{cost.label}</div>
                <div className="program-description">{cost.description}</div>
              </div>
              <div className={`breakdown-value ${cost.annual > 0 ? 'negative' : ''}`}>
                {cost.annual > 0 ? `−${formatNzd(cost.annual, 2)}/yr` : `${formatNzd(0, 2)}/yr`}
              </div>
            </div>
          ))}

          <div className="breakdown-divider" />
          <div className="breakdown-row total">
            <span className="breakdown-label">Net household income (after rent, childcare fees &amp; taxes)</span>
            <span className="breakdown-value">{formatNzd(point.net_resources, 2)}/yr</span>
          </div>

          {hasComparison && (
            <div className="breakdown-row">
              <div>
                <div className="breakdown-label">If not receiving {profile.summary.benefit_label}</div>
                <div className="program-description">
                  {point.on_benefit
                    ? `Main line includes ${profile.summary.benefit_label} at this wage level.`
                    : `${profile.summary.benefit_label} has already reached zero at this wage level, so both lines match.`}
                </div>
              </div>
              <div className="breakdown-value">
                {formatNzd(point.without_benefit.net_resources, 2)}/yr
              </div>
            </div>
          )}
        </div>
      </div>
    </details>
  )
}

export default NzProgramBreakdown
