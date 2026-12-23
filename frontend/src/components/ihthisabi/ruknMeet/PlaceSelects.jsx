import React from 'react'
import { PLACE_LEVELS, placeChoices, placeValue } from '../../../utils/ihthisabi/ruknMeetPlaces'

// District > area > unit dropdowns. `levels` says how deep to go; choosing one
// level clears the levels below it.
const PlaceSelects = ({ options, value, onChange, levels = 3, optional = false, disabled = false }) => (
  PLACE_LEVELS.slice(0, levels).map((level, depth) => {
    const choices = placeChoices(options, value, depth)
    return (
      <select
        key={level.key}
        value={value[level.key]}
        disabled={disabled || choices.length === 0}
        onChange={(e) => {
          const next = { ...value, [level.key]: e.target.value }
          PLACE_LEVELS.slice(depth + 1).forEach((below) => { next[below.key] = '' })
          onChange(next)
        }}
        aria-label={level.key.charAt(0).toUpperCase() + level.key.slice(1)}
        className="ih-filter-select pl-3"
      >
        <option value="">{optional ? level.any : level.choose}</option>
        {choices.map((child) => (
          <option key={placeValue(child)} value={placeValue(child)}>
            {child.name || `No ${level.key}`} ({child.count})
          </option>
        ))}
      </select>
    )
  })
)

export default PlaceSelects
