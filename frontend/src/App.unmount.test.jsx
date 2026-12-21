// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import App from './App'
import { calculateSeries } from './dataLookup'

const metadata = {
  year: 2026,
  defaults: { series_step: 1000 },
  states: [{ code: 'GA', name: 'Georgia' }],
  programs: [{ key: 'snap', label: 'SNAP' }],
}

vi.mock('./dataLookup', async (importOriginal) => ({
  ...(await importOriginal()),
  loadMetadata: async () => metadata,
  calculateSeries: vi.fn(),
}))

vi.mock('./sampleSeries', async (importOriginal) => ({
  ...(await importOriginal()),
  calculateSeriesForSample: vi.fn((...args) => calculateSeries(...args)),
}))

vi.mock('./components/BenefitChart', () => ({
  default: () => <div data-testid="cliff-chart" />,
}))

let host
let root

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.clearAllMocks()
})

test('unmounting US App cancels a pending calculation so a delayed series response triggers zero refinement calls', async () => {
  let resolveSeries
  const pendingSeries = new Promise((resolve) => {
    resolveSeries = resolve
  })
  calculateSeries.mockReturnValueOnce(pendingSeries)

  // Share-link URL triggers automatic series calculation on mount
  window.history.replaceState(null, '', '/?s=GA&zip=30303&ms=unmarried&p=30:a::0,4:c::0')
  await act(async () => root.render(<App />))
  await act(async () => {
    await vi.dynamicImportSettled()
  })

  expect(calculateSeries).toHaveBeenCalledTimes(1)

  // User navigates away / unmounts before the coarse series resolves
  await act(async () => root.unmount())

  // Release a cliffy coarse series that would normally trigger refinement POSTs
  await act(async () => {
    resolveSeries({
      step_annual: 1000,
      data: [
        { earned_income: 0, net_resources: 20000, snap: 5000, taxes: 0, is_cliff: false, cliff_drop_annual: 0, cliff_drivers: [] },
        {
          earned_income: 1000,
          net_resources: 18000,
          snap: 2000,
          taxes: 0,
          is_cliff: true,
          step_annual: 1000,
          cliff_drop_annual: 2000,
          cliff_drivers: [{ key: 'snap', label: 'SNAP', kind: 'benefit_loss', resource_effect_annual: -3000 }],
        },
        { earned_income: 2000, net_resources: 19000, snap: 2000, taxes: 0, is_cliff: false, cliff_drop_annual: 0, cliff_drivers: [] },
      ],
    })
    await Promise.resolve()
    await Promise.resolve()
  })

  // Still only the original coarse request; zero post-unmount refinement requests
  expect(calculateSeries).toHaveBeenCalledTimes(1)
})
