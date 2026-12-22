// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, cloneElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import CountrySwitcher from './components/CountrySwitcher'
import NzApp from './components/nz/NzApp'

vi.mock('recharts', async (load) => ({
  ...(await load()),
  ResponsiveContainer: ({ children, minHeight }) => (
    <div data-testid="responsive-container" data-min-height={minHeight}>
      {cloneElement(children, { width: 850, height: 450 })}
    </div>
  ),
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
  test.each([
    ['preview (empty basePath)', ''],
    ['canonical (/cliffwatch basePath)', '/cliffwatch'],
  ])('renders non-navigating active span preserving query params and full-page links under %s', async (_label, bp) => {
    window.history.replaceState(null, '', `${bp}/?s=GA&zip=30303`)
    await act(async () => root.render(<CountrySwitcher activeCountry="us" basePath={bp} />))

    const items = [...host.querySelectorAll('nav[aria-label="Country"] > *')]
    expect(items.map((el) => [el.tagName, el.textContent, el.getAttribute('href'), el.getAttribute('aria-current')])).toEqual([
      ['SPAN', 'United States', null, 'page'],
      ['A', 'United Kingdom', 'https://www.policyengine.org/uk/uk-cliff-watch', null],
      ['A', 'New Zealand', `${bp}/nz/`, null],
    ])

    await act(async () => {
      items[0].click()
    })
    expect(window.location.search).toBe('?s=GA&zip=30303')

    window.history.replaceState(null, '', `${bp}/nz/?profile=partners`)
    await act(async () => root.render(<CountrySwitcher activeCountry="nz" basePath={bp} />))

    const nzItems = [...host.querySelectorAll('nav[aria-label="Country"] > *')]
    expect(nzItems.map((el) => [el.tagName, el.textContent, el.getAttribute('href'), el.getAttribute('aria-current')])).toEqual([
      ['A', 'United States', `${bp}/`, null],
      ['A', 'United Kingdom', 'https://www.policyengine.org/uk/uk-cliff-watch', null],
      ['SPAN', 'New Zealand', null, 'page'],
    ])

    await act(async () => {
      nzItems[2].click()
    })
    expect(window.location.search).toBe('?profile=partners')
  })

  test('defaults to NEXT_PUBLIC_BASE_PATH when basePath prop is omitted', async () => {
    const expectedPrefix = (process.env.NEXT_PUBLIC_BASE_PATH || '').replace(/\/$/, '')
    await act(async () => root.render(<CountrySwitcher activeCountry="us" />))
    const nzLink = host.querySelector('nav[aria-label="Country"] a[href$="/nz/"]')
    expect(nzLink?.getAttribute('href')).toBe(`${expectedPrefix}/nz/`)
  })
})

describe('New Zealand CliffWatch preview (/nz)', () => {
  test('renders default example profile with zero API calls, accurate threshold & refinement copy, non-zero mobile chart canvas, and clean landmarks', async () => {
    await act(async () => root.render(<NzApp />))

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(host.querySelectorAll('h1')).toHaveLength(1)
    expect(host.querySelector('h1')?.textContent).toBe('New Zealand CliffWatch')
    expect(host.querySelector('main')).toBeNull()
    expect(host.querySelector('.results-panel h3')?.textContent).toBe('Sole parent, 1 preschooler')

    // Mobile-safe chart wrapper and canvas explicit positive minHeight
    const chartWrapper = host.querySelector('.nz-chart-wrapper')
    const chartCanvas = host.querySelector('.nz-chart-canvas')
    const responsiveContainer = host.querySelector('[data-testid="responsive-container"]')
    expect(chartWrapper).not.toBeNull()
    expect(chartCanvas).not.toBeNull()
    expect(chartCanvas.style.minHeight).toBe('360px')
    expect(responsiveContainer?.getAttribute('data-min-height')).toBe('360')

    // Headline Childcare Subsidy cliffs + accurate threshold and refinement resolution copy
    expect(host.textContent).toContain('NZ$58,750 to NZ$58,850/yr')
    expect(host.textContent).toContain('NZ$1,284/yr')
    expect(host.textContent).toContain('Childcare Subsidy')
    expect(host.textContent).toContain('net income must fall as wages rise')
    expect(host.textContent).toContain('Sampled in NZ$500/yr steps, refined to ≤NZ$100/yr around cliff zones.')
    expect(host.textContent).not.toContain('Calculated in NZ$500/year increments.')

    // Country switcher present with NZ active as non-navigating span
    const nzActive = host.querySelector('nav[aria-label="Country"] span[aria-current="page"]')
    expect(nzActive?.textContent).toBe('New Zealand')

    // Matches US/UK CliffWatch: no NZ-only "without benefit" comparison line or separate breakdown disclosure
    expect(host.textContent).not.toContain("If they weren't getting the benefit")
    expect(host.textContent).not.toContain('dashed comparison line')
    expect(host.textContent).toContain('moves off the main benefit once doing so yields higher net income')
    expect(host.querySelector('.nz-breakdown-disclosure')).toBeNull()

    // "More to come in New Zealand" teaser banner with signup & feedback links (no inline Mailchimp form)
    expect(host.textContent).toContain('More to come in New Zealand')
    const signupLink = host.querySelector('.nz-teaser-btn--primary')
    expect(signupLink?.getAttribute('href')).toBe('https://policyengine.us5.list-manage.com/subscribe?u=e5ad35332666289a0f48013c5&id=71ed1f89d8')
    expect(signupLink?.textContent).toBe('Sign up for updates')
    expect(signupLink?.getAttribute('target')).toBe('_blank')
    expect([...(signupLink?.relList || [])]).toEqual(expect.arrayContaining(['noopener', 'noreferrer']))
    const feedbackLink = host.querySelector('.nz-teaser-btn--secondary')
    expect(feedbackLink?.getAttribute('href')).toBe('mailto:hello@policyengine.org?subject=PolicyEngine%20New%20Zealand')
    expect(feedbackLink?.textContent).toBe('Share feedback')

    // Factual TY2026-27 notice + exclusions + calibration dashboard link, no inline Mailchimp form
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

  test('supports ?profile= URL state and instant switching with zero fetch calls', async () => {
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

    // A household with no reported cliff still says how much it loses gradually
    const soleCard = [...host.querySelectorAll('.nz-profile-card')].find((btn) =>
      btn.textContent.includes('Sole parent, no paid childcare'),
    )
    await act(async () => {
      soleCard.click()
    })
    expect(host.textContent).toContain('No cliff is large enough to report.')
    expect(host.textContent).toContain('The largest unbroken fall costs NZ$729 a year, as wages rise from NZ$79,000 to NZ$88,000.')

    // Switch to smooth profile (single) and confirm no-cliffs message & coarse increment label
    const singleCard = [...host.querySelectorAll('.nz-profile-card')].find((btn) =>
      btn.textContent.includes('Single adult, no children'),
    )
    await act(async () => {
      singleCard.click()
    })
    expect(window.location.search).toBe('?profile=single')
    expect(host.textContent).toContain('No drops at the wages we checked.')
    expect(host.textContent).toContain('Calculated in NZ$500/year increments.')

    // Still zero fetch calls across all switches and no NZ-only breakdown/comparison UI
    expect(host.querySelector('.nz-breakdown-disclosure')).toBeNull()
    expect(host.textContent).not.toContain("If they weren't getting the benefit")
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('CSS keeps NZ mobile padding scoped to .nz-app and ensures .nz-chart-wrapper expands with positive canvas height', () => {
    const cssPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'App.css')
    const css = readFileSync(cssPath, 'utf8')
    const nzSection = css.slice(css.indexOf('/* Country switcher & New Zealand CliffWatch preview */'))

    expect(nzSection).toContain('.nz-chart-wrapper {\n  height: auto;\n}')
    expect(nzSection).toContain('.nz-chart-wrapper .nz-chart-canvas')
    expect(nzSection).toContain('min-height: 360px;')
    expect(nzSection).toContain('.nz-app .app-hero-inner')
    expect(nzSection).toContain('.nz-app .app')
    expect(nzSection).not.toMatch(/^\s*\.app-hero-inner\s*\{/m)
    expect(nzSection).not.toMatch(/^\s*\.app\s*\{/m)
  })
})
