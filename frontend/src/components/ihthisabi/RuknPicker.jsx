import React, { useState, useEffect } from 'react'
import { api } from '../../utils/ihthisabi/api'
import { Search, Check, Loader2 } from 'lucide-react'

// Choose one existing member by searching the member list, so a Rukn ID and
// name are never typed in by hand.
function RuknPicker({ selected, onSelect, onClear }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [searching, setSearching] = useState(false)

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setResults([])
      return
    }
    let cancelled = false
    const timer = setTimeout(async () => {
      setSearching(true)
      try {
        const res = await api.get('/ihthisabi/admin/users', { params: { search: q, limit: 8 } })
        if (!cancelled) setResults(res.data.data?.users || [])
      } catch {
        if (!cancelled) setResults([])
      } finally {
        if (!cancelled) setSearching(false)
      }
    }, 350)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [query])

  if (selected) {
    const place = [selected.unit, selected.area, selected.district].filter(Boolean).join(' · ')
    return (
      <div className="flex items-start gap-2.5 rounded-xl border-2 border-primary/30 bg-primary/5 px-3 py-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-white">
          <Check className="w-4 h-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="ih-list-title">{selected.name}</p>
          <p className="ih-list-meta mt-0.5">Rukn ID: {selected.ruknId}</p>
          {place && <p className="ih-list-meta">{place}</p>}
        </div>
        <button type="button" onClick={() => { setQuery(''); setResults([]); onClear() }}
          className="-m-2 shrink-0 p-2 text-xs font-medium text-primary hover:underline">
          Change
        </button>
      </div>
    )
  }

  return (
    <div>
      <div className="relative">
        <Search className="ih-filter-icon" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} autoFocus
          placeholder="Search member by name or Rukn ID…" className="ih-field" />
        {searching && <Loader2 className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-gray-400" />}
      </div>

      {query.trim().length >= 2 && (
        <div className="ih-section-card ih-list mt-2 max-h-52 overflow-y-auto">
          {results.map((u) => {
            const place = [u.unit, u.area, u.district].filter(Boolean).join(' · ')
            return (
              <button key={u._id} type="button" onClick={() => onSelect(u)} className="ih-list-row w-full text-left">
                <span className="ih-avatar bg-primary/10 text-primary">
                  {(u.name || '?').charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="ih-list-title block">{u.name}</span>
                  <span className="ih-list-meta block">{u.ruknId}{place ? ` · ${place}` : ''}</span>
                </span>
              </button>
            )
          })}
          {!searching && results.length === 0 && (
            <p className="px-3 py-4 text-center text-sm text-gray-400">No matching member found</p>
          )}
        </div>
      )}
    </div>
  )
}

export default RuknPicker
