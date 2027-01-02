import React, { useMemo, useRef, useState } from 'react'
import { ChevronDown, Search, SlidersHorizontal } from 'lucide-react'
import { useRuknPhotos } from '../../../hooks/useRuknPhotos'
import { isBlocked } from '../../../utils/ihthisabi/ruknMeetAttendance'
import { isInPlace } from '../../../utils/ihthisabi/ruknMeetPlaces'
import Pagination from '../Pagination'
import RuknPhoto from '../RuknPhoto'
import AttendanceMarker from './AttendanceMarker'
import PlaceSelects from './PlaceSelects'

const PAGE_SIZE = 20
const NO_FILTERS = { search: '', district: '', area: '', unit: '', badge: '', photo: '' }

const addedTime = (member) => Date.parse(member.addedAt) || 0
const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })

// Members arrive in print order, which is the first choice here and also the
// order of members an option does not tell apart.
const SORTS = [
  { key: 'place', label: 'Sort by place' },
  { key: 'newest', label: 'Latest first', compare: (a, b) => addedTime(b) - addedTime(a) },
  { key: 'oldest', label: 'Oldest first', compare: (a, b) => addedTime(a) - addedTime(b) },
  { key: 'name', label: 'Name A to Z', compare: byName },
  { key: 'nameDesc', label: 'Name Z to A', compare: (a, b) => byName(b, a) },
  { key: 'ruknId', label: 'Rukn ID', compare: (a, b) => a.ruknId.localeCompare(b.ruknId, 'en', { numeric: true }) },
]

const number = (value) => value.toLocaleString('en-IN')
const dateText = (value) => new Date(value).toLocaleDateString('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata'
})

const matches = (member, { search, badge, photo, ...place }) => {
  const text = search.trim().toLowerCase()
  return (!text || member.name.toLowerCase().includes(text) || member.ruknId.toLowerCase().includes(text))
    && isInPlace(member, place)
    && (!badge || member.hasBadge === (badge === 'made'))
    && (!photo || member.hasPhoto === (photo === 'yes'))
}

// Tick the members whose badges to print. `members` come from
// GET /ihthisabi/rukn-meet/members and `selected` is a Set of Rukn IDs. Ticks
// stay while the list is searched, filtered, sorted or paged. Members marked
// Absent or Leave cannot be ticked until their mark is changed.
const MemberPicker = ({ members, options, selected, onChange, onMarked, disabled }) => {
  const [filters, setFilters] = useState(NO_FILTERS)
  const [filtersOpen, setFiltersOpen] = useState(false) // phones only
  const [sort, setSort] = useState('place')
  const [onlySelected, setOnlySelected] = useState(false)
  const [page, setPage] = useState(1)
  const top = useRef(null)

  const change = (next) => {
    setFilters((current) => ({ ...current, ...next }))
    setOnlySelected(false)
    setPage(1)
  }
  const activeFilters = Object.entries(filters).filter(([key, value]) => key !== 'search' && value).length
  // Nothing left to show: the next tick should not land in an almost empty list.
  if (onlySelected && selected.size === 0) setOnlySelected(false)

  const listed = useMemo(() => {
    const rows = members.filter((member) => (
      onlySelected ? selected.has(member.ruknId) : matches(member, filters)
    ))
    const { compare } = SORTS.find(({ key }) => key === sort)
    return compare ? rows.sort(compare) : rows
  }, [members, filters, sort, onlySelected, selected])

  const pages = Math.max(1, Math.ceil(listed.length / PAGE_SIZE))
  const current = Math.min(page, pages) // the list can shrink under an open page
  const rows = useMemo(() => listed.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE), [listed, current])
  const photoOf = useRuknPhotos(useMemo(() => rows.map((member) => member.ruknId), [rows]))

  const selectable = listed.filter((member) => !isBlocked(member.attendance))
  const ticked = selectable.filter((member) => selected.has(member.ruknId)).length
  const allTicked = ticked > 0 && ticked === selectable.length

  const toggle = (ruknIds, on) => {
    const next = new Set(selected)
    ruknIds.forEach((ruknId) => (on ? next.add(ruknId) : next.delete(ruknId)))
    onChange(next)
  }

  return (
    <section aria-label="Choose members">
      <div className="border-t border-gray-200 p-3 sm:px-5">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="ih-filter-icon" />
            <input
              type="text"
              value={filters.search}
              onChange={(e) => change({ search: e.target.value })}
              placeholder="Search name or Rukn ID"
              aria-label="Search name or Rukn ID"
              className="ih-field h-[44px] bg-black/[0.04] pr-3 text-base sm:h-9 sm:text-sm"
            />
          </div>
          <button
            type="button"
            onClick={() => setFiltersOpen((open) => !open)}
            aria-expanded={filtersOpen}
            aria-label={activeFilters ? `Filters, ${activeFilters} in use` : 'Filters'}
            className={`inline-flex h-[44px] shrink-0 items-center gap-1 rounded-full px-3 text-xs font-medium sm:hidden ${
              activeFilters ? 'bg-primary/10 text-primary' : 'bg-black/[0.04] text-gray-600'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            {activeFilters > 0 && <span>{activeFilters}</span>}
            <ChevronDown className={`h-3 w-3 transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
        <div className={`${filtersOpen ? 'grid' : 'hidden'} mt-2 grid-cols-2 gap-2 sm:!grid sm:grid-cols-3`}>
          <PlaceSelects options={options} value={filters} onChange={change} optional />
          <select value={filters.badge} onChange={(e) => change({ badge: e.target.value })}
            aria-label="Badge status" className="ih-filter-select pl-3">
            <option value="">Any badge</option>
            <option value="none">No badge yet</option>
            <option value="made">Badge generated</option>
          </select>
          <select value={filters.photo} onChange={(e) => change({ photo: e.target.value })}
            aria-label="Profile photo" className="ih-filter-select pl-3">
            <option value="">Any photo</option>
            <option value="yes">With photo</option>
            <option value="no">Without photo</option>
          </select>
          <select value={sort} onChange={(e) => { setSort(e.target.value); setPage(1) }}
            aria-label="Sort" className="ih-filter-select pl-3">
            {SORTS.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
      </div>

      <div ref={top} className="flex min-h-[52px] scroll-mt-3 flex-wrap items-center justify-between gap-x-4 border-y border-gray-200 bg-gray-50 px-3 sm:px-5">
        <label className={`flex min-h-[44px] items-center gap-3 text-sm font-medium text-gray-900 ${selectable.length && !disabled ? 'cursor-pointer' : 'opacity-60'}`}>
          <input
            type="checkbox"
            checked={allTicked}
            ref={(box) => { if (box) box.indeterminate = ticked > 0 && !allTicked }}
            disabled={disabled || !selectable.length}
            onChange={() => toggle(selectable.map((member) => member.ruknId), !allTicked)}
            className="h-5 w-5 shrink-0 accent-[#178582]"
          />
          Select all {number(selectable.length)}
        </label>
        {selected.size > 0 && (
          <div className="flex items-center gap-4 text-sm font-medium">
            <button type="button" aria-pressed={onlySelected} onClick={() => { change(NO_FILTERS); setOnlySelected(!onlySelected) }}
              className="min-h-[44px] text-primary hover:underline">
              {onlySelected ? 'Show all members' : `Show selected (${number(selected.size)})`}
            </button>
            <button type="button" disabled={disabled} onClick={() => onChange(new Set())}
              className="min-h-[44px] text-gray-600 hover:underline disabled:opacity-60">
              Clear
            </button>
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-gray-500">
          No members match.
          <button type="button" onClick={() => change(NO_FILTERS)} className="ml-2 font-medium text-primary underline">
            Clear search and filters
          </button>
        </p>
      ) : (
        <div className="ih-list">
          {rows.map((member) => {
            const blocked = isBlocked(member.attendance)
            const on = selected.has(member.ruknId) && !blocked
            return (
              <div key={member.ruknId} className={`sm:flex sm:items-center sm:pr-5 ${on ? 'bg-[#178582]/[0.07]' : ''}`}>
                <label className={`flex min-h-[60px] min-w-0 flex-1 items-center gap-3 px-3 py-2.5 sm:px-5 ${blocked || disabled ? '' : 'cursor-pointer'}`}>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={disabled || blocked}
                    onChange={() => toggle([member.ruknId], !on)}
                    className="h-5 w-5 shrink-0 accent-[#178582]"
                  />
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#02075D]/[0.07] text-sm font-semibold text-[#02075D]/70">
                    <RuknPhoto url={photoOf(member.ruknId)?.url} fallback={(member.name || '?').charAt(0).toUpperCase()} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="ih-list-title block">{member.name}</span>
                    <span className="mt-0.5 block text-xs leading-snug text-gray-500 [overflow-wrap:anywhere]">
                      {[member.ruknId, member.unit, member.area, member.district].filter(Boolean).join(', ')}
                    </span>
                    {(sort === 'newest' || sort === 'oldest') && member.addedAt && (
                      <span className="block text-xs leading-snug text-gray-500">Added {dateText(member.addedAt)}</span>
                    )}
                  </span>
                  {!blocked && (
                    <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
                      {!member.hasPhoto && <span className="ih-chip bg-gray-100 text-gray-600">No photo</span>}
                      {member.hasBadge && <span className="ih-chip bg-violet-50 text-violet-700">Badge generated</span>}
                    </span>
                  )}
                </label>
                {blocked && (
                  <div className="px-3 pb-3 sm:p-0">
                    <AttendanceMarker row={member} onMarked={onMarked} />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <Pagination
        pagination={{ current, pages, total: listed.length, limit: PAGE_SIZE }}
        onPageChange={(next) => { setPage(next); top.current.scrollIntoView({ block: 'start' }) }}
        itemLabel="members"
      />
    </section>
  )
}

export default MemberPicker
