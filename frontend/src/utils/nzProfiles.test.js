import { statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { buildCliffReport } from './cliffReport.js'
import { buildNzChartPoints, buildNzComponents, valueKey } from './nzChartModel.js'
import {
  DEFAULT_NZ_PROFILE_ID,
  NZ_METADATA,
  NZ_PROFILES,
  getNzProfile,
  hydrateNzProfileSeries,
  readNzProfileIdFromSearch,
} from './nzProfiles.js'

const expectedByProfile = {
  example: {
    points: 274,
    hidden: 38,
    zones: [
      [58750, 58850, 1284.22],
      [107050, 107150, 1441.70],
      [116050, 116150, 1488.50],
    ],
  },
  two: {
    points: 252,
    hidden: 23,
    zones: [[67650, 67750, 829.09]],
  },
  three: {
    points: 252,
    hidden: 15,
    zones: [[75750, 75850, 1156.93]],
  },
  partners: {
    points: 285,
    hidden: 30,
    zones: [
      [58750, 58850, 592.81],
      [107050, 107150, 637.99],
      [116050, 116150, 659.83],
      [125000, 125050, 880.29],
    ],
  },
  baby: {
    points: 274,
    hidden: 0,
    zones: [
      [107050, 107150, 536.04],
      [116050, 116150, 771.15],
      [125000, 125050, 1303.20],
    ],
  },
  sibling: {
    points: 285,
    hidden: 51,
    zones: [
      [58750, 58850, 647.74],
      [67650, 67750, 595.72],
      [107050, 107150, 753.94],
      [116050, 116150, 725.34],
    ],
  },
  sole: { points: 241, hidden: 18, zones: [] },
  single: { points: 241, hidden: 0, zones: [] },
  couple: { points: 241, hidden: 37, zones: [] },
}

describe('precomputed NZ profiles', () => {
  test('contains the 9 canonical NZ profiles within the 350 KB static asset budget', () => {
    const jsonPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/nzProfiles.json')
    const { size } = statSync(jsonPath)
    expect(size).toBeLessThan(350 * 1024)
    expect(NZ_PROFILES.map((p) => p.id)).toEqual(Object.keys(expectedByProfile))
    expect(DEFAULT_NZ_PROFILE_ID).toBe('example')
  })

  test.each(Object.entries(expectedByProfile))(
    'profile %s loads cleanly with zero NaN/null points and exact REPORT-same-as-us cliffs',
    (id, expected) => {
      const profile = getNzProfile(id)
      const series = hydrateNzProfileSeries(profile)
      const components = buildNzComponents(NZ_METADATA)
      const points = buildNzChartPoints(series.data, components)

      expect(series.data).toHaveLength(expected.points)

      let prevIncome = -Infinity
      for (const point of points) {
        expect(Number.isFinite(point.earned_income)).toBe(true)
        expect(Number.isFinite(point.net_resources)).toBe(true)
        expect(point.earned_income).toBeGreaterThan(prevIncome)
        prevIncome = point.earned_income

        // Chart accounting identity: earnings + sum(signed components) == net_resources
        const reconstructed = point.earnings + components.reduce(
          (sum, component) => sum + Number(point[valueKey(component)] || 0),
          0,
        )
        expect(Math.abs(reconstructed - point.net)).toBeLessThan(0.02)

        if (profile.household.benefit !== 'none') {
          expect(Number.isFinite(point.withoutBenefit)).toBe(true)
          const rawRow = series.data.find((row) => row.earned_income === point.earnings)
          expect(point.withoutBenefit).toBe(rawRow.without_benefit.net_resources)
        }
      }

      const report = buildCliffReport(points)
      expect(report.hiddenCliffCount).toBe(expected.hidden)
      expect(
        report.zones.map((z) => [z.startIncomeAnnual, z.endIncomeAnnual, z.totalDropAnnual]),
      ).toEqual(expected.zones)
      for (const cliff of report.cliffs) {
        expect(cliff.material_cliff_drivers[0].label).toBe('Childcare Subsidy')
      }
    },
  )

  test.each([
    ['example', 58750, 58850, 39725.55, 38441.33, 1284.22],
    ['two', 67650, 67750, 54709.68, 53880.59, 829.09],
    ['partners', 58750, 58850, 46751.18, 46158.37, 592.81],
  ])(
    'hand-checked checkpoint zone for %s matches exact cents',
    (id, start, end, before, after, drop) => {
      const series = hydrateNzProfileSeries(id)
      const components = buildNzComponents(NZ_METADATA)
      const report = buildCliffReport(buildNzChartPoints(series.data, components))
      expect(report.firstCliff).toMatchObject({
        startIncomeAnnual: start,
        endIncomeAnnual: end,
        beforeResourcesAnnual: before,
        afterResourcesAnnual: after,
        dropAnnual: drop,
      })
      expect(report.firstCliff.lossRate).toBeCloseTo(drop / (end - start), 8)
    },
  )

  test('pins exact after-cost no-benefit comparison values before and after benefit exhaustion', () => {
    const components = buildNzComponents(NZ_METADATA)
    const exampleSeries = hydrateNzProfileSeries('example').data
    const exampleChart = buildNzChartPoints(exampleSeries, components)
    expect(exampleSeries.find((p) => p.earned_income === 0)).toMatchObject({
      on_benefit: true,
      net_resources: 14264.02,
      without_benefit: { net_resources: -13555.02 },
    })
    expect(exampleChart.find((p) => p.earnings === 0)).toMatchObject({
      net: 14264.02,
      withoutBenefit: -13555.02,
    })

    expect(exampleSeries.find((p) => p.earned_income === 50000)).toMatchObject({
      on_benefit: false,
      net_resources: 37376.5,
      without_benefit: { net_resources: 37376.5 },
    })
    expect(exampleChart.find((p) => p.earnings === 50000)).toMatchObject({
      net: 37376.5,
      withoutBenefit: 37376.5,
    })

    expect(exampleSeries.find((p) => p.earned_income === 120000)).toMatchObject({
      on_benefit: false,
      net_resources: 50754.74,
      without_benefit: { net_resources: 50754.74 },
    })
    expect(exampleChart.find((p) => p.earnings === 120000)).toMatchObject({
      net: 50754.74,
      withoutBenefit: 50754.74,
    })

    const partnersSeries = hydrateNzProfileSeries('partners').data
    const partnersChart = buildNzChartPoints(partnersSeries, components)
    expect(partnersSeries.find((p) => p.earned_income === 20000)).toMatchObject({
      on_benefit: true,
      net_resources: 34585.25,
      without_benefit: { net_resources: 17284.98 },
    })
    expect(partnersChart.find((p) => p.earnings === 20000)).toMatchObject({
      net: 34585.25,
      withoutBenefit: 17284.98,
    })
    expect(partnersSeries.find((p) => p.earned_income === 58250)).toMatchObject({
      on_benefit: false,
      net_resources: 46588.92,
      without_benefit: { net_resources: 46588.92 },
    })
    expect(partnersChart.find((p) => p.earnings === 58250)).toMatchObject({
      net: 46588.92,
      withoutBenefit: 46588.92,
    })

    for (const profile of NZ_PROFILES) {
      if (profile.household.benefit === 'none') continue
      const points = hydrateNzProfileSeries(profile).data
      const chartPoints = buildNzChartPoints(points, components)
      const postExhaustion = points.filter((p) => !p.on_benefit)
      expect(postExhaustion.length).toBeGreaterThan(0)
      for (const point of postExhaustion) {
        expect(point.without_benefit.net_resources).toBe(point.net_resources)
        const plotted = chartPoints.find((c) => c.earnings === point.earned_income)
        expect(plotted.withoutBenefit).toBe(point.net_resources)
      }
    }
  })

  test('URL profile parsing falls back to example for missing or unknown IDs', () => {
    expect(readNzProfileIdFromSearch('')).toBe('example')
    expect(readNzProfileIdFromSearch('?profile=partners')).toBe('partners')
    expect(readNzProfileIdFromSearch('?profile=unknown')).toBe('example')
    expect(getNzProfile('nonexistent').id).toBe('example')
  })
})
