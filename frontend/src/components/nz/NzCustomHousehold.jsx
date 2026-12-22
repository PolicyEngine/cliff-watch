import { useEffect, useRef, useState } from 'react'
import { encodeNzHousehold, hasCompleteRequiredInputs } from '../../utils/nzHousehold'
import { calculateNzSeries, needsWiderStep } from '../../utils/nzSeries'
import { formatNzd } from '../../utils/nzCurrency'
import { NZ_METADATA } from '../../utils/nzProfiles'
import NzInputPanel from './NzInputPanel'
import NzResults from './NzResults'

function customProfile(household) {
  return {
    title: 'Your household',
    household,
    summary: {
      ...household,
      area_label: `Accommodation Supplement area ${household.area}`,
      adults: household.adult_ages.length,
      children: household.child_ages.length,
      childcare_hours_total: Number(household.childcare_hours.reduce((sum, h) => sum + h, 0).toFixed(2)),
      benefit_label: NZ_METADATA.programs.find(p => p.key === household.benefit)?.label || 'No main benefit',
    },
  }
}

export default function NzCustomHousehold({ baseUrl, initial, restored, returning, onDraftChange, onCalculate }) {
  const [draft, setDraft] = useState(initial)
  const [calculation, setCalculation] = useState(restored ? { inputs: initial, pending: true } : {})
  const { inputs, pending, slow, series, error } = calculation
  const results = useRef(null)

  useEffect(() => {
    if (!inputs) return
    results.current.focus()
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(() => {
      setCalculation({ inputs, pending: true, slow: true })
    }, 4000)

    calculateNzSeries(baseUrl, inputs, {
      signal,
      onCoarse: series => {
        clearTimeout(timer)
        if (!signal.aborted) setCalculation({ inputs, pending: true, series })
      },
    }).then(series => {
      if (!signal.aborted) setCalculation({ inputs, series })
    }).catch(err => {
      if (!signal.aborted) setCalculation({ inputs, error: err.message })
    }).finally(() => clearTimeout(timer))

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [baseUrl, inputs])

  function calculate(inputs) {
    onCalculate()
    // A retry needs its own request even when the inputs are unchanged.
    setCalculation({ inputs: { ...inputs }, pending: true })
  }

  const partial = series?.refinement_failed_zone_count > 0
  const wide = series?.step_annual > NZ_METADATA.step
  const planned = wide && needsWiderStep(inputs)
  let status = ''
  if (pending) status = series ? 'Checking the wages around each cliff…' : 'Calculating your household…'
  else if (series) status = 'Your chart is ready.'
  if (slow) status += ' The calculator can take a few seconds to start. We’re still working on your chart.'
  return (
    <>
      <NzInputPanel draft={draft} loading={pending}
        returning={returning}
        startOnReview={restored || (returning && hasCompleteRequiredInputs(initial))}
        onDraftChange={next => {
          setDraft(next)
          onDraftChange(next)
          setCalculation({})
        }}
        onCalculate={calculate} />
      <div ref={results} className="nz-calculation" tabIndex={-1} role="region" aria-label="Household results">
        {/* Screen readers only announce changes to a status that is already on the page. */}
        <p role="status" className="chart-note">{status}</p>
        {(error || partial || wide) && <div className="chart-note warning" role="alert">
          {(error || partial) && <p>{error || series.refinement_error}</p>}
          {partial && <p>Some cliff locations are only accurate to within {formatNzd(series.step_annual)} a year.</p>}
          {wide && <p>
            {planned ? 'This chart covers too many wages to check each one closely' : 'The calculator was slow'}, so we checked
            {' '}wages every {formatNzd(series.step_annual)} a year. This chart can miss some cliffs.
            {planned && ' Lower the chart max wages under Advanced inputs for a closer look.'}
          </p>}
          {(error || partial || !planned) && <button type="button" className="reset-btn" onClick={() => calculate(inputs)}>Retry</button>}
        </div>}
        {/* The household goes in the link the Copy button shares, never in the address. */}
        {series && <NzResults profile={customProfile(inputs)} seriesData={series}
          shareUrl={window.location.origin + window.location.pathname + encodeNzHousehold(inputs)} />}
      </div>
    </>
  )
}
