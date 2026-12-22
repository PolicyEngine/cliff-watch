import { useEffect, useRef, useState } from 'react'
import { encodeNzHousehold } from '../../utils/nzHousehold'
import { calculateNzSeries } from '../../utils/nzSeries'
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

export default function NzCustomHousehold({ baseUrl, initial, restored }) {
  const [draft, setDraft] = useState(initial)
  const [calculation, setCalculation] = useState(restored ? { inputs: initial, pending: true } : {})
  const { inputs, pending, slow, series, error } = calculation
  const results = useRef(null)
  const shareUrl = window.location.origin + window.location.pathname + encodeNzHousehold(inputs)

  useEffect(() => {
    // Only submitted households appear in links. A draft never triggers a
    // calculation on reload. Fragments stay out of HTTP requests.
    if (window.location.href !== shareUrl) window.history.replaceState(null, '', shareUrl)
  }, [shareUrl])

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
    // A retry needs its own request even when the inputs are unchanged.
    setCalculation({ inputs: { ...inputs }, pending: true })
  }

  const partial = series?.refinement_failed_zone_count > 0
  return (
    <>
      <NzInputPanel draft={draft} loading={pending} startOnReview={restored}
        onDraftChange={next => {
          setDraft(next)
          setCalculation({})
        }}
        onCalculate={calculate} />
      {inputs && (
        <div ref={results} className="nz-calculation" tabIndex={-1} role="region" aria-label="Household results">
          {pending && <p role="status" className="chart-note">
            {series ? 'Checking the wages around each cliff…' : 'Calculating your household…'}
            {slow && ' The calculator can take a few seconds to start. We’re still working on your chart.'}
          </p>}
          {(error || partial) && <div className="chart-note warning" role="alert">
            <p>{error || series.refinement_error}</p>
            {partial && <p>Some cliff locations are only accurate to within {formatNzd(series.step_annual)} a year.</p>}
            <button type="button" className="reset-btn" onClick={() => calculate(inputs)}>Retry</button>
          </div>}
          {series && <NzResults profile={customProfile(inputs)} seriesData={series} shareUrl={shareUrl} />}
        </div>
      )}
    </>
  )
}
