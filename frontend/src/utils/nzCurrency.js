export function formatNzd(value, digits = 0) {
  const numeric = Number(value || 0)
  const sign = numeric < 0 ? '−' : ''
  const abs = Math.abs(numeric).toLocaleString('en-NZ', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
  return `${sign}NZ$${abs}`
}

export function formatNzdAmount(value) {
  return formatNzd(value, Math.round(value * 100) % 100 ? 2 : 0)
}

export function formatNzdLossRate(lossRate) {
  if (!Number.isFinite(lossRate) || lossRate <= 0) {
    return 'NZ$0.00 lost per NZ$1 earned'
  }
  return `NZ$${lossRate.toFixed(2)} lost per NZ$1 earned`
}
