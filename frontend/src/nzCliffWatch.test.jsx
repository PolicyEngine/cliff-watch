// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, cloneElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import NewZealandPage from '../app/nz/page'
import CountrySwitcher from './components/CountrySwitcher'
import NzApp from './components/nz/NzApp'
import { decodeNzHousehold, encodeNzHousehold, inputsFromProfile } from './utils/nzHousehold'
import { getNzProfile } from './utils/nzProfiles'

vi.mock('../app/nz/NzClientApp', () => ({ default: () => null }))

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
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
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

// Rendering the full Recharts tree in jsdom can take several seconds on CI.
describe('New Zealand CliffWatch preview (/nz)', { timeout: 20_000 }, () => {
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
    expect(host.textContent).toContain('only when net income falls by at least NZ$2/yr as wages rise')
    expect(host.textContent).toContain('Sampled in NZ$500/yr steps, refined to ≤NZ$100/yr around cliff zones.')
    expect(host.textContent).not.toContain('Calculated in NZ$500/year increments.')

    // Country switcher present with NZ active as non-navigating span
    const nzActive = host.querySelector('nav[aria-label="Country"] span[aria-current="page"]')
    expect(nzActive?.textContent).toBe('New Zealand')

    // Matches US/UK CliffWatch: no NZ-only "without benefit" comparison line or separate breakdown disclosure
    expect(host.textContent).not.toContain("If they weren't getting the benefit")
    expect(host.textContent).not.toContain('dashed comparison line')
    expect(host.textContent).toContain('moves off the main benefit once doing so yields higher net income')
    expect(host.textContent).toContain('Jobseeker Support also ends when a person works 30 hours a week or more, even if net income falls. For a couple, this applies only when both partners work 30 hours or more.')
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
    // What we leave out or assume
    for (const sentence of [
      'We don’t count lunch breaks or travel to childcare, which it also pays for.',
      'we count the working hours of the parent who works fewer hours',
      'The household takes every Working for Families payment it qualifies for, even when it would be better off going without',
      'We round weekly hours up to a whole hour, as Work and Income can.',
      'We count weekly income in whole dollars when we reduce a benefit, as Work and Income does in its published examples for other payments.',
      'we still count up to 9 hours for each child, because the staff manual sets no work condition for them',
    ]) expect(host.textContent).toContain(sentence)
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
    expect(host.textContent).toContain('NZ$850/yr')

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

describe('custom New Zealand households', { timeout: 20_000 }, () => {
  const baseUrl = 'http://127.0.0.1:8000'
  const partners = inputsFromProfile(getNzProfile('partners'))
  const fragment = encodeNzHousehold(partners)
  const json = (payload, { status = 200 } = {}) => ({
    ok: status === 200, status, text: async () => JSON.stringify(payload),
  })
  const response = (cliff = false) => json({
    step_annual: 500,
    data: [0, 500, 1000].map((earned_income, i) => ({
      earned_income,
      partner_wages: 20000,
      childcare_subsidy: cliff && i === 0 ? 1500 : 0,
      // The service sends its balance before both costs.
      net_resources: 60000 + earned_income + (cliff && i === 0 ? 1500 : 0),
      household_costs: { rent: 23400, childcare: 7800 },
      on_benefit: false,
    })),
  })

  async function render(address, enabled = true) {
    vi.stubEnv('NEXT_PUBLIC_NZ_API_BASE_URL', enabled ? baseUrl : undefined)
    window.history.replaceState(null, '', '/cliffwatch/nz/' + address)
    await act(async () => root.render(<NzApp />))
    await act(async () => { await vi.dynamicImportSettled() })
  }

  const click = label => act(async () => {
    const button = [...host.querySelectorAll('button')].find(b => b.textContent.includes(label))
    expect(button, label).toBeDefined()
    button.click()
  })

  const openLink = hash => act(async () => {
    window.history.replaceState(null, '', hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })

  const select = (id, value) => act(async () => {
    const field = host.querySelector('#' + id)
    field.value = value
    field.dispatchEvent(new Event('change', { bubbles: true }))
  })

  test('the flag off ignores even a valid custom fragment and shows only static samples', async () => {
    await render('?profile=single' + fragment, false)
    expect(host.querySelectorAll('.nz-profile-card')).toHaveLength(9)
    expect(host.textContent).toContain('TY2026–27 static preview')
    expect(host.querySelector('.results-panel h3').textContent).toBe('Single adult, no children')
    expect(host.textContent).not.toContain('Enter your household')
    expect(host.querySelector('.nz-household')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('the flag on keeps samples local, prefills edits and copies only a fragment for a calculation', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText }, userAgent: window.navigator.userAgent })
    await render('?profile=two')
    expect(host.querySelectorAll('.nz-profile-card')).toHaveLength(9)
    expect(host.querySelector('.results-panel h3').textContent).toBe('Sole parent, 2 children')
    await click('Couple, 1 preschooler')
    await click('Enter your household')
    await act(async () => { await vi.dynamicImportSettled() })
    expect(host.querySelector('#weekly_rent').value).toBe('450')
    await select('area', '3')
    for (let i = 0; i < 4; i++) await click('Continue')
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockResolvedValueOnce(response())
    await click('Find cliffs')
    expect(fetchSpy).toHaveBeenCalledOnce()
    const [url, request] = fetchSpy.mock.calls[0]
    expect(url).toBe(baseUrl + '/api/series')
    expect(JSON.parse(request.body).household).toEqual({
      ...getNzProfile('partners').household, partners: true, area: 3,
    })
    expect(host.querySelector('.results-panel h3').textContent).toBe('Your household')
    expect(host.querySelector('.nz-chart-canvas')).toBeTruthy()
    expect(host.querySelector('.cliff-insights')).toBeTruthy()
    expect(window.location.href).toBe(window.location.origin + '/cliffwatch/nz/')
    await click('Copy share link')
    const link = new URL(writeText.mock.calls[0][0])
    expect(window.location.hash).toBe('')
    expect(link.origin).toBe(window.location.origin)
    expect(link.pathname).toBe('/cliffwatch/nz/')
    expect(link.search).toBe('')
    expect(decodeNzHousehold(link.hash)).toEqual({ ...partners, area: 3 })

    await click('Single adult, no children')
    await click('Copy share link')
    const sample = new URL(writeText.mock.calls[1][0])
    expect(sample.search).toBe('?profile=single')
    expect(sample.hash).toBe('')
    expect(window.location.hash).toBe('')
    expect(fetchSpy).toHaveBeenCalledOnce()
  })

  test('the share box shows the household link when copying fails', async () => {
    vi.stubGlobal('navigator', { userAgent: window.navigator.userAgent })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchSpy.mockResolvedValueOnce(response())
    await render(fragment)
    await click('Copy share link')
    const link = new URL(host.querySelector('.share-link-fallback').value)
    expect(decodeNzHousehold(link.hash)).toEqual(partners)
    expect(window.location.hash).toBe('')
  })

  test.each([
    ['inconsistent', fragment.replace('35%2C33', '35%2C19')],
    ['cut short', fragment.slice(0, -12)],
    ['escaped', fragment.replaceAll('=', '%3D').replaceAll('&', '%26')],
  ])('a household link that is %s says how to fix it, sends nothing and leaves the address', async (_name, hash) => {
    await render('?profile=two' + hash)
    expect(fetchSpy).not.toHaveBeenCalled()
    const alert = host.querySelector('[role=alert]').textContent
    expect(alert).toContain('Open the original link again and check that you copied all of it.')
    expect(host.querySelector('.results-panel h3').textContent).toBe('Sole parent, 2 children')
    expect(window.location.hash).toBe('')
  })

  test('a household link leaves the address at once, before the calculator answers', async () => {
    const written = vi.spyOn(window.history, 'replaceState')
    const pushed = vi.spyOn(window.history, 'pushState')
    const request = Promise.withResolvers()
    fetchSpy.mockReturnValueOnce(request.promise)
    await render(fragment + ').')
    expect(host.querySelector('#benefit').value).toBe('jobseeker_support')
    expect(window.location.href).toBe(window.location.origin + '/cliffwatch/nz/')
    await act(async () => request.resolve(response()))
    expect(host.querySelector('.nz-chart-canvas')).toBeTruthy()
    expect(window.location.hash).toBe('')
    // The first write is this test opening the link.
    const [, ...writes] = written.mock.calls.map(([, , url]) => String(url))
    expect(writes.filter(url => url.includes('household'))).toEqual([])
    expect(pushed).not.toHaveBeenCalled()
  })

  test('a typed household comes back after a look at a sample', async () => {
    await render('?profile=two')
    await click('Enter your household')
    await act(async () => { await vi.dynamicImportSettled() })
    await select('area', '4')
    await click('Single adult, no children')
    expect(host.querySelector('.results-panel h3').textContent).toBe('Single adult, no children')
    await click('Enter your household')
    // A finished household opens on the review step, without a calculation.
    expect(host.querySelector('.wizard-review-grid').textContent).toContain('area 4')
    expect(host.querySelector('.wizard-review-grid').textContent).toContain('Ages 2 (20.5 paid childcare hours/week), 7')
    await click('Back to sample')
    await click('Enter your household')
    expect(host.querySelector('.wizard-review-grid').textContent).toContain('area 4')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(window.location.hash).toBe('')
  })

  test('the next sample fills in the form when nothing was typed or the form was reset', async () => {
    await render('?profile=two')
    await click('Enter your household')
    await act(async () => { await vi.dynamicImportSettled() })
    await click('Couple, 1 preschooler')
    await click('Enter your household')
    expect(host.querySelector('#weekly_rent').value).toBe('450')
    await select('area', '4')
    await click('Reset')
    await click('Couple, 1 preschooler')
    await click('Enter your household')
    expect(host.querySelector('#weekly_rent').value).toBe('450')
    expect(host.querySelector('#area').value).toBe(String(partners.area))
  })

  test('only a household link replaces the open form', async () => {
    fetchSpy.mockImplementation(async () => response())
    await render('')
    await click('Enter your household')
    await act(async () => { await vi.dynamicImportSettled() })
    await select('area', '4')
    await openLink('#main')
    expect(host.querySelector('#area').value).toBe('4')
    await openLink(fragment.slice(0, -12))
    expect(host.querySelector('[role=alert]').textContent).toContain('Open the original link again')
    expect(host.querySelector('#area').value).toBe('4')
    expect(window.location.hash).toBe('')
    expect(fetchSpy).not.toHaveBeenCalled()

    await openLink(fragment)
    expect(host.querySelector('[role=alert]')).toBeNull()
    expect(host.querySelector('.wizard-review-grid').textContent).toContain(`area ${partners.area}`)
    expect(fetchSpy).toHaveBeenCalledOnce()
    await click('Single adult, no children')
    await click('Enter your household')
    expect(host.querySelector('.wizard-review-grid').textContent).toContain(`area ${partners.area}`)
    expect(fetchSpy).toHaveBeenCalledOnce()
  })

  describe('keeping a household link from other scripts', () => {
    // Stands in for Google Analytics. It loads after the page's own script and
    // notes every address it can find, whenever the address could have changed.
    const seen = []
    const look = event => seen.push(window.location.href, String(event?.oldURL), String(event?.newURL))
    const events = ['popstate', 'hashchange', 'nzhouseholdlink']
    const private_ = () => expect(seen.filter(url => /household(=|%3D)/i.test(url))).toEqual([])

    // The page as the server sends it, so these fail if the script goes missing.
    function loadPage(address, enabled) {
      vi.stubEnv('NEXT_PUBLIC_NZ_API_BASE_URL', enabled ? baseUrl : undefined)
      window.history.replaceState(null, '', '/cliffwatch/nz/' + address)
      const page = new DOMParser().parseFromString(renderToStaticMarkup(<NewZealandPage />), 'text/html')
      const scripts = [...page.querySelectorAll('script:not([type])')]
      expect(scripts).toHaveLength(1)
      window.eval(scripts[0].textContent)
      events.forEach(name => window.addEventListener(name, look, true))
      for (const name of ['pushState', 'replaceState']) {
        const change = window.history[name]
        window.history[name] = (...args) => {
          look()
          change.apply(window.history, args)
          look()
        }
      }
      look()
    }

    beforeEach(() => { seen.length = 0 })
    afterEach(() => {
      events.forEach(name => window.removeEventListener(name, look, true))
      delete window.history.pushState
      delete window.history.replaceState
    })

    const settle = () => act(async () => { await new Promise(resolve => { setTimeout(resolve, 30) }) })
    const mount = async () => {
      await act(async () => root.render(<NzApp />))
      await act(async () => { await vi.dynamicImportSettled() })
    }

    test.each([true, false])('on the first load, with the form on: %s', async enabled => {
      fetchSpy.mockImplementation(async () => response())
      loadPage('?profile=two' + fragment, enabled)
      expect(window.location.href).toBe(window.location.origin + '/cliffwatch/nz/?profile=two')
      await mount()
      expect(host.querySelector('.results-panel h3').textContent)
        .toBe(enabled ? 'Your household' : 'Sole parent, 2 children')
      expect(window.nzHouseholdLink).toBeUndefined()
      private_()
    })

    test.each([true, false])('on a page that is already open, then Back and Forward, with the form on: %s', async enabled => {
      fetchSpy.mockImplementation(async () => response())
      loadPage('?profile=two', enabled)
      await mount()
      // What the browser does when someone follows a link to the same page.
      await act(async () => { window.location.hash = fragment })
      await settle()
      expect(window.location.hash).toBe('')
      expect(host.querySelector('.results-panel h3').textContent)
        .toBe(enabled ? 'Your household' : 'Sole parent, 2 children')
      expect(window.nzHouseholdLink).toBeUndefined()
      expect(fetchSpy).toHaveBeenCalledTimes(enabled ? 1 : 0)
      for (const move of ['back', 'forward']) {
        await act(async () => window.history[move]())
        await settle()
        expect(window.location.hash).toBe('')
      }
      private_()
    })

    test('in a browser that can stop a link first, it never reaches the address', async () => {
      // jsdom has no Navigation API.
      delete window.nzHouseholdGuard
      const navigation = new EventTarget()
      vi.stubGlobal('navigation', navigation)
      const heard = vi.fn()
      fetchSpy.mockImplementation(async () => response())
      loadPage('?profile=two', true)
      navigation.addEventListener('navigate', heard)
      await mount()
      const go = async (hash, props) => {
        const event = Object.assign(new Event('navigate', { cancelable: true }), {
          destination: { url: new URL(hash, window.location).href }, hashChange: true, ...props,
        })
        await act(async () => navigation.dispatchEvent(event))
        return event.defaultPrevented
      }
      expect(await go(fragment)).toBe(true)
      expect(host.querySelector('.results-panel h3').textContent).toBe('Your household')
      expect(heard).not.toHaveBeenCalled()
      // Another page cleans its own address, so let the browser go there.
      expect(await go('/cliffwatch/nz/?profile=single' + fragment, { hashChange: false })).toBe(false)
      expect(heard).not.toHaveBeenCalled()
      expect(await go('#main')).toBe(false)
      expect(heard).toHaveBeenCalledOnce()
      private_()
    })

    test('other links on the page still work as usual', async () => {
      loadPage('', true)
      await act(async () => { window.location.hash = '#main' })
      await settle()
      expect(window.location.hash).toBe('#main')
      expect(seen.some(url => url.endsWith('#main'))).toBe(true)
      expect(window.nzHouseholdLink).toBeUndefined()
    })
  })

  test('a wider step says the chart can miss cliffs and offers a retry', async () => {
    const wide = { ...JSON.parse(await response().text()), step_annual: 2500 }
    fetchSpy.mockResolvedValueOnce(json({}, { status: 504 })).mockResolvedValueOnce(json(wide))
      .mockResolvedValueOnce(response())
    await render(fragment)
    expect(host.querySelector('[role=alert]').textContent).toContain('checked wages every NZ$2,500 a year. This chart can miss some cliffs.')
    await click('Retry')
    expect(host.querySelector('[role=alert]')).toBeNull()
  })

  test('a chart that starts with wider steps says why, and has nothing to retry', async () => {
    const wide = { ...JSON.parse(await response().text()), step_annual: 2500 }
    fetchSpy.mockImplementation(async () => json(wide))
    const inputs = inputsFromProfile(getNzProfile('partners'))
    await render(encodeNzHousehold({
      ...inputs, child_ages: Array(6).fill(3), childcare_hours: Array(6).fill(10), maxPay: 1_000_000,
    }))
    const warning = host.querySelector('[role=alert]')
    expect(warning.textContent).toContain('This chart can miss some cliffs. Lower the chart max wages')
    expect(warning.textContent).not.toContain('slow')
    expect(warning.querySelector('button')).toBeNull()
  })

  test('a wider chart carries its warning while the finer check is still running', async () => {
    const wide = { ...JSON.parse(await response(true).text()), step_annual: 2500 }
    fetchSpy.mockResolvedValueOnce(json({}, { status: 504 })).mockResolvedValueOnce(json(wide))
      .mockReturnValue(new Promise(() => {}))
    await render(fragment)
    expect(host.querySelector('.nz-chart-canvas')).toBeTruthy()
    expect(host.querySelector('.nz-calculation [role=status]').textContent).toContain('Checking the wages')
    expect(host.querySelector('[role=alert]').textContent).toContain('This chart can miss some cliffs.')
    expect(host.querySelector('[role=alert] button').textContent).toBe('Retry')
  })

  test('the link says what opening it does', async () => {
    fetchSpy.mockResolvedValueOnce(response())
    await render(fragment)
    expect(host.querySelector('#nz-share-privacy').textContent)
      .toBe('Anyone with the link can see your household details. Opening it sends them to PolicyEngine’s calculator.')
  })

  test('editing or calculating clears the message about a broken link', async () => {
    fetchSpy.mockImplementation(async () => response())
    await render(fragment)
    const broken = fragment.slice(0, -12)
    await openLink(broken)
    expect(host.querySelector('[role=alert]').textContent).toContain('Open the original link again')
    await click('Find cliffs')
    expect(host.querySelector('[role=alert]')).toBeNull()
    await openLink(broken)
    await select('benefit', 'none')
    expect(host.querySelector('[role=alert]')).toBeNull()
  })

  test('an unfinished household comes back without the note about the sample', async () => {
    await render('')
    await click('Enter your household')
    await act(async () => { await vi.dynamicImportSettled() })
    expect(host.textContent).toContain('We filled in the sample you chose')
    await click('Reset')
    await select('area', '3')
    await click('Single adult, no children')
    await click('Enter your household')
    expect(host.querySelector('#area').value).toBe('3')
    expect(host.textContent).not.toContain('We filled in the sample you chose')
  })

  test('one status stays on the page and announces each stage', async () => {
    const coarse = Promise.withResolvers()
    const refinement = Promise.withResolvers()
    fetchSpy.mockReturnValueOnce(coarse.promise).mockReturnValueOnce(refinement.promise)
    await render('?profile=partners')
    await click('Enter your household')
    await act(async () => { await vi.dynamicImportSettled() })
    const status = host.querySelector('.nz-calculation [role=status]')
    expect(status.textContent).toBe('')
    for (let i = 0; i < 4; i++) await click('Continue')
    await click('Find cliffs')
    expect(status.textContent).toBe('Calculating your household…')
    await act(async () => coarse.resolve(response(true)))
    expect(status.textContent).toBe('Checking the wages around each cliff…')
    await act(async () => refinement.resolve(response(true)))
    expect(status.textContent).toBe('Your chart is ready.')
    expect(status.isConnected).toBe(true)
    await select('benefit', 'none')
    expect(status.textContent).toBe('')
    expect(status.isConnected).toBe(true)
  })

  test('a shared household calculates on load, explains a slow start, and retries a service error', async () => {
    const request = Promise.withResolvers()
    fetchSpy.mockReturnValueOnce(request.promise).mockResolvedValueOnce(response())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await render(fragment)
    expect(fetchSpy).toHaveBeenCalledOnce()
    expect(host.querySelector('#benefit').value).toBe('jobseeker_support')
    expect(host.querySelector('[role=status]').textContent).toContain('Calculating')
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(host.querySelector('[role=status]').textContent).toContain('few seconds')
    const error = 'The childcare engine could not calculate these fees.'
    await act(async () => request.resolve(json({ error }, { status: 422 })))
    expect(host.querySelector('[role=alert]').textContent).toContain(error)
    expect(host.querySelector('.nz-chart-canvas')).toBeNull()
    await click('Retry')
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(fetchSpy.mock.calls[1][1].body).toBe(fetchSpy.mock.calls[0][1].body)
    expect(host.querySelector('.nz-chart-canvas')).toBeTruthy()
    expect(host.querySelector('[role=alert]')).toBeNull()
  })

  test('edits cancel the previous request and ignore its late response even if fetch ignores abort', async () => {
    const old = Promise.withResolvers()
    fetchSpy.mockReturnValueOnce(old.promise).mockResolvedValueOnce(response())
    await render(fragment)
    await select('benefit', 'none')
    expect(fetchSpy.mock.calls[0][1].signal.aborted).toBe(true)
    expect(window.location.hash).toBe('')
    await click('Find cliffs')
    expect(JSON.parse(fetchSpy.mock.calls[1][1].body).household.benefit).toBe('none')
    await act(async () => old.resolve(json({ error: 'Stale result.' }, { status: 504 })))
    expect(host.textContent).not.toContain('Stale result.')
    expect(host.querySelector('.chart-subtitle').textContent).toContain('No main benefit')
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  test('opening a share link in the same tab restores the original household after edits', async () => {
    const link = encodeNzHousehold({ ...partners, hourly_wage: 25.5, childcare_hourly_fee: 9.75 })
    fetchSpy.mockImplementation(async () => response())
    await render(link)
    await select('benefit', 'none')
    await openLink(link)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(host.querySelector('#benefit').value).toBe('jobseeker_support')
    expect(host.querySelector('.chart-subtitle').textContent).toContain('NZ$9.75/h')
    expect(host.querySelector('details.chart-note').textContent).toContain('NZ$25.50/h')
  })

  test('returning to a sample cancels pending refinements and removes the custom link', async () => {
    const refinement = Promise.withResolvers()
    fetchSpy.mockResolvedValueOnce(response(true)).mockReturnValueOnce(refinement.promise)
    await render(fragment)
    expect(host.querySelector('.cliff-insights').textContent).toContain('Childcare Subsidy')
    expect(host.textContent).toContain('Checking the wages')
    await click('Single adult, no children')
    expect(fetchSpy.mock.calls[1][1].signal.aborted).toBe(true)
    await act(async () => refinement.resolve(response()))
    expect(host.querySelector('.results-panel h3').textContent).toBe('Single adult, no children')
    expect(window.location.hash).toBe('')
    expect(host.querySelector('[role=alert]')).toBeNull()
  })

  test('a refinement error keeps the original chart and offers a retry', async () => {
    const error = 'The calculator timed out.'
    fetchSpy.mockResolvedValueOnce(response(true))
      .mockResolvedValueOnce(json({ error }, { status: 504 }))
    await render(fragment)
    expect(host.querySelector('.nz-chart-canvas')).toBeTruthy()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(host.querySelector('[role=alert]').textContent).toContain(error)
    expect(host.querySelector('[role=alert] button').textContent).toBe('Retry')
  })
})
