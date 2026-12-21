import { useMemo, useState } from 'react'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { niceTicks } from '../../utils/niceTicks'
import { formatNzd } from '../../utils/nzCurrency'
import { buildCliffReport, filterMaterialCliffDrivers } from '../../utils/cliffReport'
import {
  COMPARISON,
  COMPOSITION_OPTIONS,
  EARNINGS_AREA,
  MEASURE_OPTIONS,
  MTR_CAP,
  MTR_LINE,
  MTR_OTHER_AREA,
  MTR_OTHER_KEY,
  NET_LINE,
  VIEW_COPY,
  buildNzChartPoints,
  buildNzComponents,
  contributionKey,
  fmtNzd,
  hasMaterialMtrResidual,
  materialLevelComponents,
  materialMtrComponents,
  mtrAxisFor,
  signedNiceTicks,
  valueKey,
} from '../../utils/nzChartModel'
import NzChartTooltip from './NzChartTooltip'

const CLIFF_HIGHLIGHT_STYLES = {
  severe: {
    stroke: '#DC2626',
    dotFill: '#DC2626',
    fill: '#FCA5A5',
  },
  moderate: {
    stroke: '#D97706',
    dotFill: '#D97706',
    fill: '#FCD34D',
  },
  mild: {
    stroke: '#CA8A04',
    dotFill: '#CA8A04',
    fill: '#FDE68A',
  },
}

const fmtPercentTick = (value) => `${Math.round(value * 100)}%`

function NzBenefitChart({
  data,
  compare = false,
  metadata,
}) {
  const [measure, setMeasure] = useState('income')
  const [composition, setComposition] = useState('total')
  const [hiddenKeys, setHiddenKeys] = useState(() => new Set())
  const [showCliffHighlights, setShowCliffHighlights] = useState(true)

  const isMtr = measure === 'mtr'
  const isByProgram = composition === 'by_program'
  const view = `${measure}:${composition}`
  const copy = VIEW_COPY[view]
  const hasRealData = Boolean(data?.length)

  const isVisible = (key) => !hiddenKeys.has(key)
  const toggleKey = (key) => {
    setHiddenKeys((current) => {
      const next = new Set(current)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  const components = useMemo(() => buildNzComponents(metadata), [metadata])

  const points = useMemo(() => (
    hasRealData ? buildNzChartPoints(data, components) : []
  ), [components, data, hasRealData])

  const levelComponents = useMemo(
    () => (hasRealData ? materialLevelComponents(points, components) : []),
    [components, hasRealData, points],
  )
  const mtrComponents = useMemo(
    () => (hasRealData ? materialMtrComponents(points, components) : []),
    [components, hasRealData, points],
  )
  const showResidual = useMemo(
    () => hasRealData && hasMaterialMtrResidual(points),
    [hasRealData, points],
  )

  const visibleLevelComponents = levelComponents.filter((component) => isVisible(component.key))
  const visibleMtrComponents = mtrComponents.filter((component) => isVisible(component.key))

  const cliffReport = useMemo(() => buildCliffReport(points), [points])
  const highlightedCliffs = cliffReport.cliffs || []
  const reportableCliffKeys = useMemo(() => (
    new Set(
      highlightedCliffs.map((cliff) => (
        `${Math.round(cliff.startIncomeAnnual)}:${Math.round(cliff.endIncomeAnnual)}`
      )),
    )
  ), [highlightedCliffs])

  const previewedCliffKeys = useMemo(() => (
    new Set(
      points
        .filter((point) => point?.has_upcoming_cliff)
        .map((point) => (
          `${Math.round(Number(point?.earnings || 0))}:${Math.round(Number(point?.upcoming_cliff_income || 0))}`
        ))
        .filter((key) => reportableCliffKeys.has(key)),
    )
  ), [points, reportableCliffKeys])

  const deadZoneBands = useMemo(() => {
    if (!points.length) {
      return []
    }

    const lastIncome = Number(points[points.length - 1]?.earnings || 0)

    return (cliffReport.zones || [])
      .map((zone) => {
        const startIncome = Number(zone.startIncomeAnnual || 0)
        const recoveryIncome = zone.recoveryIncomeAnnual ?? lastIncome

        if (recoveryIncome <= startIncome) {
          return null
        }

        return {
          startIncome,
          recoveryIncome,
          tone: zone.severity?.tone || zone.cliffs?.[0]?.severity?.tone || 'mild',
        }
      })
      .filter(Boolean)
  }, [cliffReport.zones, points])

  const axes = useMemo(() => {
    if (!hasRealData) {
      return {
        xTicks: [0],
        netTicks: [0],
        detailTicks: [0],
        mtr: { ticks: [0, 0.25, 0.5, 0.75, 1], domain: [0, MTR_CAP] },
      }
    }

    const earnings = points.map((point) => point.earnings)
    const xMin = Math.min(...earnings)
    const xMax = Math.max(...earnings)
    const netValues = isVisible(NET_LINE.key) ? points.map((point) => point.net) : []
    if (compare && isVisible(COMPARISON.key)) {
      netValues.push(...points.map((point) => point.withoutBenefit || 0))
    }
    const netMin = Math.min(0, ...netValues)
    const netMax = Math.max(0, ...netValues)

    let detailMax = netMax
    let detailMin = netMin
    points.forEach((point) => {
      let positiveStack = isVisible(EARNINGS_AREA.key) ? Math.max(0, point.earnings) : 0
      let negativeStack = 0
      visibleLevelComponents.forEach((component) => {
        const value = Number(point[valueKey(component)] || 0)
        if (value > 0) {
          positiveStack += value
        } else {
          negativeStack += value
        }
      })
      detailMax = Math.max(detailMax, positiveStack)
      detailMin = Math.min(detailMin, negativeStack)
    })

    const mtrKeys = isByProgram
      ? [
        ...visibleMtrComponents.map(contributionKey),
        ...(showResidual && isVisible(MTR_OTHER_KEY) ? [MTR_OTHER_KEY] : []),
      ]
      : []

    return {
      xTicks: niceTicks(xMax - xMin).map((offset) => xMin + offset),
      netTicks: niceTicks(netMax),
      detailTicks: signedNiceTicks(detailMin, detailMax),
      mtr: mtrAxisFor(points, mtrKeys),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compare, hasRealData, hiddenKeys, isByProgram, points, showResidual, visibleLevelComponents, visibleMtrComponents])

  const yAxisProps = useMemo(() => {
    if (isMtr) {
      return {
        domain: axes.mtr.domain,
        ticks: axes.mtr.ticks,
        tickFormatter: fmtPercentTick,
        allowDataOverflow: true,
        label: 'Marginal tax rate',
      }
    }
    if (isByProgram) {
      return {
        domain: [axes.detailTicks[0], axes.detailTicks[axes.detailTicks.length - 1]],
        ticks: axes.detailTicks,
        tickFormatter: fmtNzd,
        allowDataOverflow: false,
        label: 'Annual amount (NZ$)',
      }
    }
    return {
      domain: [0, axes.netTicks[axes.netTicks.length - 1]],
      ticks: axes.netTicks,
      tickFormatter: fmtNzd,
      allowDataOverflow: false,
      label: 'Annual amount (NZ$)',
    }
  }, [axes, isByProgram, isMtr])

  const legendItems = useMemo(() => {
    if (!isMtr) {
      const lines = compare ? [NET_LINE, COMPARISON] : [NET_LINE]
      return isByProgram ? [...lines, EARNINGS_AREA, ...levelComponents] : lines
    }
    if (!isByProgram) {
      return [MTR_LINE]
    }
    return [
      MTR_LINE,
      ...mtrComponents,
      ...(showResidual ? [MTR_OTHER_AREA] : []),
    ]
  }, [compare, isByProgram, isMtr, levelComponents, mtrComponents, showResidual])

  const showCliffChip = highlightedCliffs.length > 0 && !(isMtr && isByProgram)
  const showDeadZones = showCliffHighlights && !isByProgram
  const showCliffDots = showCliffHighlights && !isMtr

  const resolveCliff = (point) => {
    const currentStart = Number(point?.earnings || 0) - Number(point?.step_annual || 0)
    const currentEnd = Number(point?.earnings || 0)
    const currentKey = `${Math.round(currentStart)}:${Math.round(currentEnd)}`
    const upcomingKey = `${Math.round(Number(point?.earnings || 0))}:${Math.round(Number(point?.upcoming_cliff_income || 0))}`

    if (point?.has_upcoming_cliff && reportableCliffKeys.has(upcomingKey)) {
      return {
        kind: 'upcoming',
        dropAnnual: Number(point.upcoming_cliff_drop_annual || 0),
        targetIncome: Number(point.upcoming_cliff_income || 0),
        drivers: point.upcoming_cliff_drivers || [],
      }
    }

    if (
      point?.is_cliff
      && reportableCliffKeys.has(currentKey)
      && !previewedCliffKeys.has(currentKey)
    ) {
      return {
        kind: 'current',
        dropAnnual: Number(point.cliff_drop_annual || 0),
        targetIncome: Number(point.earnings || 0),
        drivers: filterMaterialCliffDrivers(point.cliff_drivers || []),
      }
    }

    return null
  }

  const lineType = isMtr ? 'stepBefore' : 'linear'
  const fixedWages = axes.xTicks[0]
  const zeroLineEmphasized = isByProgram || (isMtr && axes.mtr.domain[0] < 0)

  const wrapperClassName = [
    'chart-wrapper',
    'chart-wrapper--full',
    'nz-chart-wrapper',
    isByProgram ? 'chart-wrapper--program-detail' : '',
  ].filter(Boolean).join(' ')

  return (
    <div className={wrapperClassName}>
      <div className="chart-panel-header">
        <div>
          <h4>{copy.title}</h4>
          <p>{copy.description}</p>
          {hasRealData && fixedWages > 0 && (
            <p>
              Other household members earn {formatNzd(fixedWages, Number.isInteger(fixedWages) ? 0 : 2)} per year.
              Their wages stay fixed as Adult 1’s wages change.
            </p>
          )}
        </div>
        <div className="chart-view-toggles">
          <div className="chart-view-toggle" role="tablist" aria-label="Measure">
            {MEASURE_OPTIONS.map((option) => {
              const isActive = measure === option.key
              return (
                <button
                  key={option.key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`chart-view-button ${isActive ? 'active' : ''}`}
                  onClick={() => setMeasure(option.key)}
                >
                  {option.label}
                </button>
              )
            })}
          </div>
          <div className="chart-view-toggle" role="tablist" aria-label="Breakdown">
            {COMPOSITION_OPTIONS.map((option) => {
              const isActive = composition === option.key
              return (
                <button
                  key={option.key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`chart-view-button ${isActive ? 'active' : ''}`}
                  onClick={() => setComposition(option.key)}
                >
                  {option.label}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      <div className="chart-legend">
        {legendItems.map((item) => {
          const isLine = !item.fill
          return (
            <button
              key={item.key}
              type="button"
              className={`chart-toggle ${isVisible(item.key) ? 'active' : ''}`}
              onClick={() => toggleKey(item.key)}
              style={{
                '--legend-stroke': item.stroke,
              }}
            >
              <span
                className={`chart-legend-swatch ${isLine ? 'chart-legend-swatch--line' : ''}`}
                style={{
                  '--legend-stroke': item.stroke,
                  '--legend-fill': item.fill || 'transparent',
                }}
              />
              <span>{item.label}</span>
            </button>
          )
        })}
        {showCliffChip ? (
          <button
            type="button"
            className={`chart-toggle ${showCliffHighlights ? 'active' : ''}`}
            onClick={() => setShowCliffHighlights((current) => !current)}
            style={{
              '--legend-stroke': CLIFF_HIGHLIGHT_STYLES.severe.stroke,
            }}
          >
            <span
              className="chart-legend-swatch chart-legend-swatch--dot"
              style={{
                '--legend-stroke': CLIFF_HIGHLIGHT_STYLES.severe.stroke,
                '--legend-fill': CLIFF_HIGHLIGHT_STYLES.severe.dotFill,
              }}
            />
            <span>Cliff highlights</span>
          </button>
        ) : null}
      </div>

      <div className="chart-canvas nz-chart-canvas" style={{ minHeight: 360 }}>
        <ResponsiveContainer width="100%" height="100%" minHeight={360}>
          <ComposedChart
            key={view}
            data={points}
            margin={{ top: 10, right: 20, left: 16, bottom: 10 }}
            stackOffset={isByProgram ? 'sign' : undefined}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#e5e2dd" vertical={false} />
            <XAxis
              dataKey="earnings"
              type="number"
              domain={[axes.xTicks[0], axes.xTicks[axes.xTicks.length - 1]]}
              ticks={axes.xTicks}
              tickFormatter={fmtNzd}
              label={{ value: 'Annual household wages and salaries (NZ$)', position: 'bottom', offset: -5, fill: '#6b7280', fontSize: 11 }}
              tick={{ fill: '#6b7280', fontSize: 11 }}
              axisLine={{ stroke: '#e5e2dd' }}
              tickLine={{ stroke: '#e5e2dd' }}
            />
            <YAxis
              domain={yAxisProps.domain}
              ticks={yAxisProps.ticks}
              tickFormatter={yAxisProps.tickFormatter}
              allowDataOverflow={yAxisProps.allowDataOverflow}
              width={78}
              label={{
                value: yAxisProps.label,
                angle: -90,
                position: 'insideLeft',
                dx: -6,
                style: { textAnchor: 'middle', fill: '#6b7280', fontSize: 11 },
              }}
              tick={{ fill: '#6b7280', fontSize: 11 }}
              axisLine={{ stroke: '#e5e2dd' }}
              tickLine={{ stroke: '#e5e2dd' }}
            />
            <Tooltip
              content={(
                <NzChartTooltip
                  compare={compare && isVisible(COMPARISON.key)}
                  measure={measure}
                  composition={composition}
                  components={components}
                  isVisible={isVisible}
                  resolveCliff={resolveCliff}
                  showResidual={showResidual}
                />
              )}
            />
            <ReferenceLine
              y={0}
              stroke={zeroLineEmphasized ? '#475569' : '#cbd5e1'}
              strokeWidth={zeroLineEmphasized ? 2.2 : 1.1}
            />
            {isMtr ? (
              <ReferenceLine
                y={MTR_CAP}
                stroke="#DC2626"
                strokeDasharray="4 4"
                strokeOpacity={0.55}
              />
            ) : null}

            {showDeadZones
              ? deadZoneBands.map((zone) => (
                <ReferenceArea
                  key={`dead-zone-${zone.startIncome}-${zone.recoveryIncome}`}
                  x1={zone.startIncome}
                  x2={zone.recoveryIncome}
                  fill="#FCA5A5"
                  fillOpacity={0.28}
                  strokeOpacity={0}
                  ifOverflow="extendDomain"
                />
              ))
              : null}

            {!isMtr && isByProgram && isVisible(EARNINGS_AREA.key) ? (
              <Area
                type="linear"
                dataKey="earnings"
                stackId="stack"
                stroke={EARNINGS_AREA.stroke}
                fill={EARNINGS_AREA.fill}
                fillOpacity={0.9}
                strokeOpacity={0.38}
                strokeWidth={1.15}
                strokeLinejoin="round"
                strokeLinecap="round"
                isAnimationActive={false}
              />
            ) : null}

            {!isMtr && isByProgram
              ? visibleLevelComponents.map((component) => (
                <Area
                  key={component.key}
                  type="linear"
                  dataKey={valueKey(component)}
                  stackId="stack"
                  stroke={component.hideStroke ? 'none' : component.stroke}
                  fill={component.fill}
                  fillOpacity={component.group === 'tax' ? 0.78 : 0.9}
                  strokeOpacity={component.hideStroke ? 0 : 0.38}
                  strokeWidth={component.hideStroke ? 0 : 1.15}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  isAnimationActive={false}
                />
              ))
              : null}

            {isMtr && isByProgram
              ? visibleMtrComponents.map((component) => (
                <Area
                  key={component.key}
                  type="stepBefore"
                  dataKey={contributionKey(component)}
                  stackId="stack"
                  stroke={component.hideStroke ? 'none' : component.stroke}
                  fill={component.fill}
                  fillOpacity={component.group === 'tax' ? 0.78 : 0.9}
                  strokeOpacity={component.hideStroke ? 0 : 0.38}
                  strokeWidth={component.hideStroke ? 0 : 1.15}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  isAnimationActive={false}
                />
              ))
              : null}

            {isMtr && isByProgram && showResidual && isVisible(MTR_OTHER_KEY) ? (
              <Area
                type="stepBefore"
                dataKey={MTR_OTHER_KEY}
                stackId="stack"
                stroke="none"
                fill={MTR_OTHER_AREA.fill}
                fillOpacity={0.85}
                strokeOpacity={0}
                isAnimationActive={false}
              />
            ) : null}

            {!isMtr && compare && isVisible(COMPARISON.key) ? (
              <Line
                type="linear"
                dataKey={COMPARISON.key}
                stroke={COMPARISON.stroke}
                strokeWidth={COMPARISON.strokeWidth}
                strokeDasharray="5 3"
                dot={false}
                isAnimationActive={false}
                activeDot={{ r: 4, fill: COMPARISON.stroke, stroke: '#ffffff', strokeWidth: 2 }}
              />
            ) : null}

            {!isMtr && isVisible(NET_LINE.key) ? (
              <Line
                type={lineType}
                dataKey="net"
                stroke={NET_LINE.stroke}
                strokeWidth={NET_LINE.strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
                dot={false}
                isAnimationActive={false}
                activeDot={{ r: 6, fill: '#111827', stroke: '#ffffff', strokeWidth: 2 }}
              />
            ) : null}

            {isMtr && isVisible(MTR_LINE.key) ? (
              <Line
                type="stepBefore"
                dataKey="marginal_tax_rate"
                stroke={MTR_LINE.stroke}
                strokeWidth={MTR_LINE.strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
                activeDot={{ r: 5, fill: '#111827', stroke: '#ffffff', strokeWidth: 2 }}
              />
            ) : null}

            {showCliffDots
              ? highlightedCliffs.map((cliff) => {
                const style = CLIFF_HIGHLIGHT_STYLES[cliff.severity?.tone] || CLIFF_HIGHLIGHT_STYLES.moderate
                return (
                  <ReferenceDot
                    key={`cliff-dot-${cliff.startIncomeAnnual}-${cliff.endIncomeAnnual}`}
                    x={cliff.startIncomeAnnual}
                    y={cliff.beforeResourcesAnnual}
                    r={isByProgram ? 5.5 : 4.75}
                    fill={style.dotFill}
                    stroke="#ffffff"
                    strokeWidth={2.25}
                    ifOverflow="extendDomain"
                    isFront
                  />
                )
              })
              : null}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

export default NzBenefitChart
