'use client'

import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import CountrySwitcher from '../CountrySwitcher'
import NzProfilePicker from './NzProfilePicker'
import NzResults from './NzResults'
import { blankInputs, decodeNzHousehold, inputsFromProfile, isNzHouseholdHash } from '../../utils/nzHousehold'
import {
  DEFAULT_NZ_PROFILE_ID,
  NZ_METADATA,
  NZ_PROFILES,
  buildNzShareUrl,
  getNzProfile,
  hydrateNzProfileSeries,
  readNzProfileIdFromSearch,
  syncNzUrlToProfile,
} from '../../utils/nzProfiles'

const NzCustomHousehold = lazy(() => import('./NzCustomHousehold'))
const CALIBRATION_DASHBOARD_URL = 'https://microcosm.institute/calibration/dashboard/microcosm?country=nz'
const NZ_UPDATES_SIGNUP_URL = 'https://policyengine.us5.list-manage.com/subscribe?u=e5ad35332666289a0f48013c5&id=71ed1f89d8'
const NZ_FEEDBACK_MAILTO = 'mailto:hello@policyengine.org?subject=PolicyEngine%20New%20Zealand'

function readSelection(enabled, initialProfileId) {
  if (initialProfileId) return { id: getNzProfile(initialProfileId).id }
  if (typeof window === 'undefined') return { id: DEFAULT_NZ_PROFILE_ID }
  const { search } = window.location
  const hash = window.nzHouseholdLink || window.location.hash
  const id = readNzProfileIdFromSearch(search)
  if (!enabled || !isNzHouseholdHash(hash)) return { id }
  const draft = decodeNzHousehold(hash)
  return draft ? { id, draft, restored: true } : { id, invalid: true }
}

export default function NzApp({ initialProfileId }) {
  const apiBaseUrl = process.env.NEXT_PUBLIC_NZ_API_BASE_URL?.trim()
  const [selection, setSelection] = useState(() => readSelection(apiBaseUrl, initialProfileId))
  const profile = getNzProfile(selection.id)
  // Someone who looks at a sample can come back to the household they typed or
  // opened from a link. It stays in memory only.
  const kept = useRef(selection.draft)

  useEffect(() => {
    // Take a household link out of the address as soon as we have read it, so its
    // details stay out of browser history and Google Analytics.
    delete window.nzHouseholdLink
    const { href, origin, pathname } = window.location
    if (!selection.draft) syncNzUrlToProfile(selection.id)
    else if (href !== origin + pathname) window.history.replaceState(null, '', pathname)
  }, [selection])

  useEffect(() => {
    if (!apiBaseUrl) return
    // A visitor can reopen the original link after editing its household.
    const restore = () => {
      if (!isNzHouseholdHash(window.location.hash)) return
      const next = readSelection(true)
      if (next.invalid) {
        setSelection(previous => ({ ...previous, invalid: true }))
        return
      }
      kept.current = next.draft
      setSelection(previous => ({ ...next, revision: (previous.revision || 0) + 1 }))
    }
    window.addEventListener('hashchange', restore)
    return () => window.removeEventListener('hashchange', restore)
  }, [apiBaseUrl])

  function toggleForm() {
    setSelection({
      id: profile.id,
      draft: selection.draft ? null : kept.current || inputsFromProfile(profile),
      returning: Boolean(kept.current),
    })
  }

  function clearInvalid() {
    setSelection(previous => previous.invalid ? { ...previous, invalid: false } : previous)
  }

  function keepDraft(draft) {
    clearInvalid()
    // Reset throws the household away, so the next sample fills in the form.
    kept.current = JSON.stringify(draft) === JSON.stringify(blankInputs()) ? null : draft
  }

  return (
    <div className="app-shell nz-app">
      <header className="app-hero">
        <div className="app-hero-inner">
          <div className="app-hero-top">
            <div>
              <span className="nz-preview-badge">Preview · TY2026–27</span>
              <h1>New Zealand CliffWatch</h1>
            </div>
            <CountrySwitcher activeCountry="nz" />
          </div>
          <p>
            Explore how New Zealand benefits, refundable tax credits, childcare subsidies, and taxes create resource cliffs as wages and salaries rise.
          </p>
        </div>
      </header>

      <div className="app">
        <section className="nz-teaser-banner" aria-label="More to come in New Zealand">
          <div className="nz-teaser-copy">
            <h2>More to come in New Zealand</h2>
            <p>
              {apiBaseUrl
                ? 'PolicyEngine is building open-source tools to model how tax and benefit changes affect New Zealand households.'
                : 'PolicyEngine is building open-source New Zealand tax-benefit tools — including custom household modeling and economy-wide reform microsimulation.'}
            </p>
          </div>
          <div className="nz-teaser-actions">
            <a
              href={NZ_UPDATES_SIGNUP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="nz-teaser-btn nz-teaser-btn--primary"
            >
              Sign up for updates
            </a>
            <a
              href={NZ_FEEDBACK_MAILTO}
              className="nz-teaser-btn nz-teaser-btn--secondary"
            >
              Share feedback
            </a>
          </div>
        </section>

        <section className="nz-preview-notice" aria-label="Preview scope and methodology">
          <p>
            <strong>{apiBaseUrl ? 'TY2026–27 preview' : 'TY2026–27 static preview:'}</strong>{' '}
            {apiBaseUrl
              ? 'Choose one of 9 samples or enter your household. We use '
              : 'This preview displays 9 precomputed representative New Zealand households modeled with '}
            <strong>PolicyEngine NZ</strong> and Axiom’s statutory <code>rulespec-nz</code> Childcare Subsidy rules
            (rules as at {NZ_METADATA.rules_as_of}). Covered programs include Income Tax, ACC Earners’ Levy, IETC,
            Working for Families (FTC, IWTC, MFTC, Best Start), Jobseeker Support, Sole Parent Support, Accommodation
            Supplement, Winter Energy Payment, MSD Childcare Subsidy (Schedule 2), and FamilyBoost. Excludes Student
            Loan repayments, KiwiSaver contributions, Temporary Additional Support, Disability Allowance, and 20 Hours
            ECE.{' '}
            <a
              href={CALIBRATION_DASHBOARD_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="nz-preview-link"
            >
              View the NZ Microcosm calibration dashboard (610 targets) →
            </a>
          </p>
        </section>

        <NzProfilePicker
          profiles={NZ_PROFILES}
          selectedId={selection.draft ? null : profile.id}
          onSelect={id => setSelection({ id })}
          onEnter={apiBaseUrl ? toggleForm : undefined}
        />

        {selection.invalid && (
          <p role="alert" className="chart-note warning">
            We couldn’t open this household link. Open the original link again and check that you copied all of it.
            You can also choose a sample or enter your household.
          </p>
        )}
        {selection.draft ? (
          <Suspense fallback={<p role="status">Loading household form…</p>}>
            <NzCustomHousehold key={selection.revision} baseUrl={apiBaseUrl}
              initial={selection.draft} restored={selection.restored}
              returning={selection.returning} onDraftChange={keepDraft} onCalculate={clearInvalid} />
          </Suspense>
        ) : (
          <NzResults profile={profile} seriesData={hydrateNzProfileSeries(profile)}
            shareUrl={buildNzShareUrl(profile.id)} />
        )}
      </div>
    </div>
  )
}
