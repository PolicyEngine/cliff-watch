// @vitest-environment jsdom
import { act, cloneElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import CountrySwitcher from './components/CountrySwitcher'
import NzApp from './components/nz/NzApp'

vi.mock('recharts', async (load) => ({
  ...(await load()),
  ResponsiveContainer: ({ children }) => cloneElement(children, { width: 850, height: 450 }),
}))

let host
let root
let fetchSpy

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  window.history.replaceState(null, '', '/nz/')
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('Unexpected fetch call on static /nz preview')
  })
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  fetchSpy.mockRestore()
  vi.clearAllMocks()
})

describe('CountrySwitcher', () => {
  test('renders US, UK, and NZ links with the right active state', async () => {
    await act(async () => root.render(<CountrySwitcher activeCountry="us" />))
    const links = [...host.querySelectorAll('nav[aria-label="Country"] a')]
    expect(links.map((el) => [el.textContent, el.getAttribute('href'), el.getAttribute('aria-current')])).toEqual([
      ['United States', '/', 'page'],
      ['United Kingdom', 'https://www.policyengine.org/uk/uk-cliff-watch', null],
      ['New Zealand', expect.stringMatching(/^\/nz\/?$/), null],
    ])

    await act(async () => root.render(<CountrySwitcher activeCountry="nz" />))
    const nzLinks = [...host.querySelectorAll('nav[aria-label="Country"] a')]
    expect(nzLinks[0].getAttribute('aria-current')).toBeNull()
    expect(nzLinks[2].getAttribute('aria-current')).toBe('page')
  })
})

describe('New Zealand CliffWatch preview (/nz)', () => {
  test('renders default example profile with zero API calls, NZ$ formatting, disclosures, and calibration link', async () => {
    await act(async () => root.render(<NzApp />))

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(host.querySelector('h1')?.textContent).toBe('New Zealand CliffWatch')
    expect(host.querySelector('.results-panel h3')?.textContent).toBe('Sole parent, 1 preschooler')

    // Headline Childcare Subsidy cliffs for example profile in NZ$
    expect(host.textContent).toContain('NZ$58,750 to NZ$58,850/yr')
    expect(host.textContent).toContain('NZ$1,284/yr')
    expect(host.textContent).toContain('Childcare Subsidy')

    // Country switcher present with NZ active
    const nzNavLink = host.querySelector('nav[aria-label="Country"] a[aria-current="page"]')
    expect(nzNavLink?.textContent).toBe('New Zealand')

    // Factual TY2026-27 notice + exclusions + calibration dashboard link, no Mailchimp signup
    expect(host.textContent).toContain('7 December 2026')
    expect(host.textContent).toContain('Student Loan repayments')
    expect(host.textContent).toContain('KiwiSaver contributions')
    expect(host.textContent).toContain('Temporary Additional Support')
    expect(host.textContent).toContain('Disability Allowance')
    expect(host.textContent).toContain('20 Hours ECE')
    const dashboardLink = host.querySelector('a[href="https://microcosm.institute/calibration/dashboard/microcosm?country=nz"]')
    expect(dashboardLink).not.toBeNull()
    expect(host.querySelector('form[action*="list-manage.com"]')).toBeNull()
  })

  test('supports ?profile= URL state, instant switching with zero fetch calls, and interactive ProgramBreakdown', async () => {
    window.history.replaceState(null, '', '/nz/?profile=partners')
    await act(async () => root.render(<NzApp />))

    expect(host.querySelector('.results-panel h3')?.textContent).toBe('Couple, 1 preschooler')
    expect(host.textContent).toContain('NZ$593/yr')
    expect(window.location.search).toBe('?profile=partners')

    // Switch to TWO profile by clicking its card
    const twoCard = [...host.querySelectorAll('.nz-profile-card')].find((btn) =>
      btn.textContent.includes('Sole parent, 2 children'),
    )
    expect(twoCard).toBeDefined()
    await act(async () => {
      twoCard.click()
    })

    expect(host.querySelector('.results-panel h3')?.textContent).toBe('Sole parent, 2 children')
    expect(window.location.search).toBe('?profile=two')
    expect(host.textContent).toContain('NZ$67,650 to NZ$67,750/yr')
    expect(host.textContent).toContain('NZ$829/yr')

    // Switch to smooth profile (single) and confirm no-cliffs message
    const singleCard = [...host.querySelectorAll('.nz-profile-card')].find((btn) =>
      btn.textContent.includes('Single adult, no children'),
    )
    await act(async () => {
      singleCard.click()
    })
    expect(window.location.search).toBe('?profile=single')
    expect(host.textContent).toContain('No cliffs detected at this resolution.')

    // Inspect interactive ProgramBreakdown disclosure
    const breakdownDetails = host.querySelector('.nz-breakdown-disclosure')
    expect(breakdownDetails).not.toBeNull()
    const wageSelect = host.querySelector('#nz-breakdown-wage-select')
    expect(wageSelect).not.toBeNull()
    expect(host.textContent).toContain('Total benefits + refundable tax credits')
    expect(host.textContent).toContain('If not receiving Jobseeker Support')

    // Still zero fetch calls across all switches
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
