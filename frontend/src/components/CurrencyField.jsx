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
  describedBy,
  errorMessage,
}) {
  const inputRef = useRef(null)
  const lastUnit = useRef(unit)
  const [invalid, setInvalid] = useState(false)
  const displayValue = value ? String(value) : ''
  const error = invalid && errorMessage
  const description = [describedBy, help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ')

  useLayoutEffect(() => {
    const field = inputRef.current
    const changedUnit = lastUnit.current !== unit
    lastUnit.current = unit
    // On a unit change, convert the last valid amount even if the value
    // currently on screen exceeds the new unit's maximum.
    if (changedUnit && (field.validity.badInput || field.validity.rangeUnderflow)) return
    if (changedUnit || field !== field.ownerDocument.activeElement) {
      field.value = displayValue
      setInvalid(false)
    }
  }, [displayValue, unit])

  // A field keeps an edit it can't accept to itself. If its limits then change
  // and the edit becomes valid, the saved value has to catch up with the screen.
  useLayoutEffect(() => {
    const field = inputRef.current
    if (field.validity.valid && field.value !== displayValue) {
      setInvalid(false)
      onChange(field.value === '' ? 0 : field.valueAsNumber)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [min, max, required])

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
        if (!field.validity.valid) return
        setInvalid(false)
        onChange(field.value === '' ? 0 : field.valueAsNumber)
      }}
      onBlur={({ currentTarget: field }) => {
        // Wait until people leave the field, so the "3" in "30" isn't an error.
        if (field.validity.valid) field.value = displayValue
        else if (!field.validity.valueMissing) setInvalid(true)
      }}
    />
  )
  const message = error && <small className="form-field-error" id={`${id}-error`} role="alert">{error}</small>

  if (compact) {
    const field = (
      <label className="compact-field">
        <span>{label} ({unit})</span>
        {input}
      </label>
    )
    // Text inside the label would become part of the field's name.
    return errorMessage ? <div>{field}{message}</div> : field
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
