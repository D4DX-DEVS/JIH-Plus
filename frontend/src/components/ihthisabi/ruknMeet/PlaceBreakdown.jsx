import React from 'react'
import { ChevronLeft } from 'lucide-react'
import { PLACE_LEVELS, placeChoices, placeValue } from '../../../utils/ihthisabi/ruknMeetPlaces'

const number = (value) => value.toLocaleString('en-IN')

const details = (node) => [
  node.leave && `${number(node.leave)} on leave`,
  node.absent && `${number(node.absent)} absent`,
  node.withoutPhoto && `${number(node.withoutPhoto)} without photo`,
].filter(Boolean).join(', ') || 'All have photos'

// The districts, or the areas / units inside the chosen place, with how many
// badges each has. Choosing one selects it for the badge file.
const PlaceBreakdown = ({ options, value, disabled, onChoose, onBack }) => {
  const chosen = PLACE_LEVELS.filter(({ key }) => value[key]).length
  const depth = Math.min(chosen, PLACE_LEVELS.length - 1)
  const { key: level } = PLACE_LEVELS[depth]
  const places = placeChoices(options, value, depth)
  if (!places.length) return null

  const largest = Math.max(...places.map((node) => node.count))
  const parent = depth > 0 && value[PLACE_LEVELS[depth - 1].key]
  const heading = { district: 'Districts', area: 'Areas', unit: 'Units' }[level]

  return (
    <section aria-label={heading} className="border-t border-gray-200 px-2 pb-2 pt-3 sm:px-3 sm:pb-3">
      <div className="mb-1 flex min-h-[32px] items-center gap-1 px-2">
        {depth > 0 && (
          <button type="button" onClick={() => onBack(depth - 1)} disabled={disabled}
            aria-label="Back" title="Back"
            className="ih-icon-btn -ml-2 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50">
            <ChevronLeft className="h-4 w-4" />
          </button>
        )}
        <h2 className="min-w-0 truncate text-sm font-semibold text-gray-900">
          {heading}{parent && parent !== '-' ? ` in ${parent}` : ''}
        </h2>
      </div>

      <div className="grid gap-x-2 sm:grid-cols-2 2xl:grid-cols-3">
        {places.map((node) => {
          const badges = node.count - node.leave - node.absent
          const share = (count) => ({ width: `${(count / largest) * 100}%` })
          const active = value[level] === placeValue(node)
          return (
            <button
              key={placeValue(node)}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => onChoose(depth, placeValue(node))}
              className={`min-h-[56px] rounded-xl px-2 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[#178582] disabled:opacity-60 ${
                active ? 'bg-[#178582]/10' : 'hover:bg-gray-50'
              }`}
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-sm font-medium text-gray-900">{node.name || `No ${level}`}</span>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-gray-900">{number(badges)}</span>
              </span>
              <span className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
                <span className="bg-[#178582]" style={share(badges)} />
                <span className="bg-amber-400" style={share(node.leave)} />
                <span className="bg-red-500" style={share(node.absent)} />
              </span>
              <span className="mt-1 block truncate text-xs text-gray-500">{details(node)}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

export default PlaceBreakdown
