import { statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { selectActivePoint } from '../../scripts/exportNzProfiles.mjs'
import { buildCliffReport } from './cliffReport.js'
import { buildNzChartPoints, buildNzComponents, valueKey } from './nzChartModel.js'
import {
  DEFAULT_NZ_PROFILE_ID,
  NZ_METADATA,
  NZ_PROFILES,
  getNzProfile,
  hydrateNzProfileSeries,
  largestGradualFall,
  recomputeNzDeltas,
  readNzProfileIdFromSearch,
} from './nzProfiles.js'

const expectedByProfile = {
  example: {
    points: 274,
    hidden: 48, // while the Minimum Family Tax Credit tops up pay, the ACC levy costs NZ$8.75 a step
    gradual: [79000, 96000, 1416.50],
    zones: [
      [58750, 58850, 1284.21],
      [107050, 107150, 1441.71],
      [116050, 116150, 1488.51],
    ],
  },
  two: {
    points: 252,
    hidden: 56,
    gradual: [79000, 88000, 728.50],
    zones: [[67650, 67750, 850.32]],
  },
  three: {
    points: 252,
    hidden: 38,
    gradual: [31500, 43000, 201.25],
    zones: [[75750, 75850, 1156.92]],
  },
  partners: {
    points: 285,
    hidden: 30,
    gradual: [79000, 93500, 776.25],
    zones: [
      [58750, 58850, 592.80],
      [107050, 107150, 638.00],
      [116050, 116150, 659.84],
      [125000, 125050, 880.29],
    ],
  },
  baby: {
    points: 274,
    hidden: 0,
    gradual: null,
    zones: [
      [107050, 107150, 547.15],
      [116050, 116150, 782.45],
      [125000, 125050, 1318.13],
    ],
  },
  sibling: {
    points: 285,
    hidden: 52, // plus one fall of 23 cents, too small to count
    gradual: [79000, 96000, 1390.49],
    zones: [
      [58750, 58850, 647.73],
      [67650, 67750, 621.73],
      [107050, 107150, 727.95],
      [116050, 116150, 725.35],
    ],
  },
  sole: { points: 241, hidden: 52, gradual: [79000, 88000, 728.50], zones: [] },
  single: { points: 241, hidden: 0, gradual: null, zones: [] },
  couple: { points: 241, hidden: 37, gradual: [79000, 93500, 1211.25], zones: [] },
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
      }

      const report = buildCliffReport(points)
      expect(report.hiddenCliffCount).toBe(expected.hidden)
      expect(
        report.zones.map((z) => [z.startIncomeAnnual, z.endIncomeAnnual, z.totalDropAnnual]),
      ).toEqual(expected.zones)
      const gradual = largestGradualFall(points, report.cliffs)
      expect(gradual && [
        gradual.startIncomeAnnual, gradual.endIncomeAnnual, Math.round(gradual.dropAnnual * 100) / 100,
      ]).toEqual(expected.gradual)
      for (const cliff of report.cliffs) {
        expect(cliff.material_cliff_drivers[0].label).toBe('Childcare Subsidy')
      }
    },
  )

  test.each([
    ['example', 58750, 58850, 39725.54, 38441.33, 1284.21],
    ['two', 67650, 67750, 54814.51, 53964.19, 850.32],
    ['partners', 58750, 58850, 46751.17, 46158.37, 592.80],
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

  test('pins exact net income values on plotted chart points and max(with, without) benefit switching', () => {
    const components = buildNzComponents(NZ_METADATA)
    const exampleChart = buildNzChartPoints(hydrateNzProfileSeries('example').data, components)
    expect(exampleChart.find((p) => p.earnings === 0)?.net).toBe(14264.06)
    // At NZ$36,000 (19.8h/wk), Sole Parent Support is still optimal; at NZ$36,500 (20.1h/wk),
    // coming off SPS unlocks IWTC + MFTC and increases net income, so the main curve switches off benefit.
    const ex36k = exampleChart.find((p) => p.earnings === 36000)
    const ex36500 = exampleChart.find((p) => p.earnings === 36500)
    const ex49500 = exampleChart.find((p) => p.earnings === 49500)
    // Work and Income ignores $1,040 a year of pay ($20 a week) for childcare and drops the cents of the year,
    // so Sole Parent Support is 52 x ($521.52 - 30% of $90) - 70% of ($34,960 - $13,000) = $10,343.04.
    expect(ex36k).toMatchObject({ net: 28417.01, on_benefit: true, sole_parent_support: 10343.04, in_work_tax_credit: 0 })
    expect(ex36500).toMatchObject({ net: 32596.19, on_benefit: false, sole_parent_support: 0, in_work_tax_credit: 7670, minimum_family_tax_credit: 5399.5 })
    expect(ex49500).toMatchObject({ net: 37324.84, on_benefit: false, sole_parent_support: 0, in_work_tax_credit: 7670 })
    expect(exampleChart.find((p) => p.earnings === 50000)?.net).toBe(37487.09)
    expect(exampleChart.find((p) => p.earnings === 120000)?.net).toBe(50754.74)
    expect(exampleChart.every((p) => p.without_benefit === undefined)).toBe(true)

    const partnersChart = buildNzChartPoints(hydrateNzProfileSeries('partners').data, components)
    expect(partnersChart.find((p) => p.earnings === 20000)?.net).toBe(34585.29)
    expect(partnersChart.find((p) => p.earnings === 43000)).toMatchObject({ net: 38043.67, on_benefit: true, jobseeker_support: 10566.4 })
    expect(partnersChart.find((p) => p.earnings === 43500)).toMatchObject({ net: 38401.55, on_benefit: false, jobseeker_support: 0, in_work_tax_credit: 7670 })
    expect(partnersChart.find((p) => p.earnings === 58250)?.net).toBe(46588.92)
  })

  test('selectActivePoint rejects malformed non-finite net_resources instead of coercing to zero', () => {
    const validAlt = { net_resources: 77638.05 }
    expect(() => selectActivePoint({ net_resources: null, without_benefit: validAlt }, true, 'test')).toThrow(/Invalid primary net_resources/)
    expect(() => selectActivePoint({ net_resources: Number.NaN, without_benefit: validAlt }, true, 'test')).toThrow(/Invalid primary net_resources/)
    expect(() => selectActivePoint({ net_resources: 73272.15, without_benefit: { net_resources: null } }, true, 'test')).toThrow(/Invalid without_benefit\.net_resources/)
    expect(() => selectActivePoint({ net_resources: 73272.15, without_benefit: { net_resources: Number.NaN } }, true, 'test')).toThrow(/Invalid without_benefit\.net_resources/)
    expect(selectActivePoint({ net_resources: 73272.15, without_benefit: validAlt }, true)).toEqual({
      active: validAlt,
      useWithoutBenefit: true,
    })
    expect(selectActivePoint({ net_resources: 73272.15, without_benefit: validAlt }, false)).toEqual({
      active: { net_resources: 73272.15, without_benefit: validAlt },
      useWithoutBenefit: false,
    })
  })

  test('a fall of cents is not a cliff, even when a benefit ends there', () => {
    const at = (earned_income, net_resources, sole_parent_support) =>
      ({ earned_income, net_resources, sole_parent_support, taxes: 0 })
    const flags = after => recomputeNzDeltas([at(40000, 60000, 3000), at(40500, after, 0)])[1]
    expect(flags(59999.99)).toMatchObject({ is_cliff: false, cliff_drop_annual: 0, cliff_drivers: [] })
    expect(flags(59998.01).is_cliff).toBe(false)
    expect(flags(59998)).toMatchObject({ is_cliff: true, cliff_drop_annual: 2 })
    expect(flags(59998).cliff_drivers[0].key).toBe('sole_parent_support')
  })

  test('the report compares amounts as shown, to the cent', () => {
    // 34.34 hours a week at $5.64. The subsidy falls by $499.9904 exactly, and by $500.00 as rounded.
    const at = (earned_income, net_resources, childcare_subsidy) =>
      ({ earned_income, net_resources, childcare_subsidy, taxes: 0 })
    const report = after => buildCliffReport(recomputeNzDeltas([at(58750, 50000, 10071.24), at(58850, 49740.75, after)]))
    expect(report(9571.24).cliffs).toHaveLength(1)
    expect(report(9571.25)).toMatchObject({ cliffs: [], hiddenCliffCount: 1 })
  })

  test('URL profile parsing falls back to example for missing or unknown IDs', () => {
    expect(readNzProfileIdFromSearch('')).toBe('example')
    expect(readNzProfileIdFromSearch('?profile=partners')).toBe('partners')
    expect(readNzProfileIdFromSearch('?profile=unknown')).toBe('example')
    expect(getNzProfile('nonexistent').id).toBe('example')
  })
})
