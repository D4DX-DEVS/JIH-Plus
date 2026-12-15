import React from 'react'

// Member lists: all / photo uploaded / photo not uploaded. `counts` is the
// photoCounts object the members endpoints return ({ all, uploaded, missing }).
// A plain flex track, not .ih-segment, which folds into a 2x2 grid on phones.
const OPTIONS = [
  { value: '', label: 'All', countKey: 'all' },
  { value: 'uploaded', label: 'With photo', countKey: 'uploaded' },
  { value: 'missing', label: 'No photo', countKey: 'missing' },
]

const PhotoFilter = ({ value, onChange, counts, className = '' }) => (
  <div
    role="radiogroup"
    aria-label="Profile photo"
    className={`flex items-center gap-0.5 overflow-x-auto rounded-full bg-black/[0.045] p-1 ${className}`}
  >
    {OPTIONS.map((option) => {
      const active = value === option.value
      const count = counts?.[option.countKey]
      return (
        <button
          key={option.countKey}
          type="button"
          role="radio"
          aria-checked={active}
          onClick={() => onChange(option.value)}
          className={`ih-segment-btn ${active ? 'ih-segment-btn-active' : ''}`}
        >
          {option.label}
          {count != null && (
            <span className={`tabular-nums ${active ? 'text-gray-500' : 'text-gray-400'}`}>{count}</span>
          )}
        </button>
      )
    })}
  </div>
)

export default PhotoFilter
