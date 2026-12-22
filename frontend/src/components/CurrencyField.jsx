import { useLayoutEffect, useRef, useState } from 'react'

function InfoTooltip({ text }) {
  return (
    <span className="info-tooltip-wrapper">
      <span className="info-tooltip-icon">i</span>
      <span className="info-tooltip-text">{text}</span>
    </span>
  )
}

export default function CurrencyField({
  id,
  label,
  value,
  onChange,
  compact = false,
  unit = '$/year',
  min = 0,
  max,
  step = 'any',
  required = false,
  tooltip,
  help,
  errorMessage,
}) {
  const inputRef = useRef(null)
  const lastUnit = useRef(unit)
  const [invalid, setInvalid] = useState(false)
  const displayValue = value ? String(value) : ''
  const error = invalid && errorMessage
  const description = [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ')

  useLayoutEffect(() => {
    const field = inputRef.current
    const changedUnit = lastUnit.current !== unit
    lastUnit.current = unit
    // On a unit change, convert the last valid amount even if the value
    // currently on screen exceeds the new unit's maximum.
    if (invalid && (!changedUnit || field.validity.badInput || field.validity.rangeUnderflow)) return
    if (changedUnit || field !== field.ownerDocument.activeElement) {
      field.value = displayValue
      if (changedUnit) setInvalid(false)
    }
  }, [displayValue, unit, invalid])

  const input = (
    <input
      ref={inputRef}
      type="number"
      inputMode="decimal"
      id={id}
      min={min}
      max={max}
      step={step}
      required={required}
      aria-invalid={error ? true : undefined}
      aria-describedby={description || undefined}
      onInvalid={() => setInvalid(true)}
      placeholder={min === 0 ? '0' : undefined}
      defaultValue={displayValue}
      onChange={({ currentTarget: field }) => {
        // The browser owns incomplete number tokens, which can expose an
        // empty .value while validity.badInput distinguishes them from a clear.
        setInvalid(!field.validity.valid)
        if (field.validity.valid) onChange(field.value === '' ? 0 : field.valueAsNumber)
      }}
      onBlur={({ currentTarget: field }) => {
        if (field.validity.valid) field.value = displayValue
      }}
    />
  )
  const message = error && <small className="form-field-error" id={`${id}-error`}>{error}</small>

  if (compact) {
    return (
      <label className="compact-field">
        <span>{label} ({unit})</span>
        {input}
        {message}
      </label>
    )
  }

  return (
    <div className="form-group">
      <label htmlFor={id}>
        {label} ({unit})
        {tooltip ? <InfoTooltip text={tooltip} /> : null}
      </label>
      {input}
      {help && <small id={`${id}-help`}>{help}</small>}
      {message}
    </div>
  )
}
