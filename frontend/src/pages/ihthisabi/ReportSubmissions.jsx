import React, { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, Search, SlidersHorizontal, ChevronDown, MapPin, Users, MessageSquare,
  Send, ArrowUpDown, X as CloseIcon, Inbox, Download
} from 'lucide-react'
import toast from 'react-hot-toast'
import { api } from '../../utils/ihthisabi/api'
import ResponsiveTable from '../../components/tables/ResponsiveTable.jsx'
import Pagination from '../../components/ihthisabi/Pagination'

const PAGE_SIZE = 20

const ROLE_LABEL = { rukn: 'Rukn', unitAdmin: 'Unit Admin', mekhalaNazim: 'Mekhala Nazim' }

const SORTS = [
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['unit', 'Unit A–Z'],
  ['unit-desc', 'Unit Z–A'],
  ['district', 'District A–Z'],
  ['name', 'Name A–Z']
]

// Every filter lives in the URL, so opening a submission and coming back keeps them.
const FILTER_KEYS = ['q', 'role', 'district', 'area', 'unit', 'reply', 'from', 'to']

// Unit admins and mekhala nazims report for a body, so the row leads with that
// body's name; members report for themselves and lead with their own name.
const rowTitle = (s) => {
  if (s.submittedRole === 'unitAdmin') return s.unit || s.name || 'Unknown unit'
  if (s.submittedRole === 'mekhalaNazim') return s.mekhala || s.name || 'Unknown mekhala'
  return s.name || s.ruknId || 'Unknown'
}

const rowPerson = (s) =>
  s.submittedRole === 'rukn' ? s.ruknId : [s.name, s.ruknId].filter(Boolean).join(' · ')

const rowLocation = (s) => {
  const parts = s.submittedRole === 'rukn' ? [s.district, s.area, s.unit] : [s.district, s.area]
  return parts.filter(Boolean).join(' - ') || (s.submittedRole === 'mekhalaNazim' ? 'Mekhala' : '—')
}

const formatDate = (value) => {
  const d = value ? new Date(value) : null
  if (!d || Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

// A YYYY-MM-DD picker value as the start/end of that day in the admin's own timezone.
const dayBoundary = (day, end) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return null
  const d = new Date(`${day}T${end ? '23:59:59.999' : '00:00:00'}`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

// The URL's filters as API params. The list and the CSV export send the same ones.
const apiFilters = (p) => {
  const req = { sort: p.get('sort') || 'newest' }
  ;['role', 'district', 'area', 'unit', 'reply'].forEach((k) => { if (p.get(k)) req[k] = p.get(k) })
  if (p.get('q')) req.search = p.get('q')
  const from = dayBoundary(p.get('from'), false)
  const to = dayBoundary(p.get('to'), true)
  if (from) req.from = from
  if (to) req.to = to
  return req
}

const ReplyMark = ({ replied, small }) => (
  <span className={`inline-flex items-center gap-1 font-medium leading-none ${small ? 'text-[10px]' : 'text-[11px]'} ${
    replied ? 'text-blue-500' : 'text-amber-600'
  }`}>
    {replied ? <MessageSquare className={small ? 'w-2.5 h-2.5' : 'w-3 h-3'} /> : <Send className={small ? 'w-2.5 h-2.5' : 'w-3 h-3'} />}
    {replied ? 'Replied' : 'Reply'}
  </span>
)

const ReportSubmissions = () => {
  const { formId } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [searchInput, setSearchInput] = useState(params.get('q') || '')

  const get = (key) => params.get(key) || ''

  // Any filter change goes back to page 1; only a page change keeps its page.
  const setFilter = (patch) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)))
      if (!('page' in patch)) next.delete('page')
      return next
    }, { replace: true })
  }

  useEffect(() => {
    const t = setTimeout(() => {
      if (searchInput.trim() !== get('q')) setFilter({ q: searchInput.trim() })
    }, 400)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput])

  const query = params.toString()
  useEffect(() => {
    let cancelled = false
    const p = new URLSearchParams(query)
    const req = { reportId: formId, limit: PAGE_SIZE, page: p.get('page') || 1, ...apiFilters(p) }

    setLoading(true)
    api.get('/ihthisabi/admin/report-submissions', { params: req })
      .then((res) => { if (!cancelled) setData(res.data.data) })
      .catch((err) => { if (!cancelled) toast.error(err.response?.data?.message || 'Failed to load submissions') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [formId, query])

  const report = data?.report
  const submissions = data?.submissions || []
  const pagination = data?.pagination
  const facets = data?.facets || { districts: [], areas: [], units: [] }
  const targetRoles = report?.targetRoles?.length ? report.targetRoles : ['rukn', 'unitAdmin']
  const multiRole = targetRoles.length > 1
  const activeFilterCount = FILTER_KEYS.filter((k) => k !== 'q' && get(k)).length
  const openSubmission = (id) => navigate(`/ihthisabi/admin/dynamic-forms/submissions/${id}`)
  const serialOf = (index) => ((pagination?.current || 1) - 1) * PAGE_SIZE + index + 1

  // Every row matching the current filters and sort, not just this page.
  const handleExport = async () => {
    if (exporting) return
    setExporting(true)
    try {
      const res = await api.get('/ihthisabi/admin/report-submissions/export', {
        params: { reportId: formId, ...apiFilters(params), tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
        responseType: 'blob'
      })
      const name = (report?.title || 'report').replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 60) || 'report'
      const url = URL.createObjectURL(res.data)
      const link = document.createElement('a')
      link.href = url
      link.download = `${name} - submissions ${new Date().toISOString().slice(0, 10)}.csv`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
      toast.success('CSV exported')
    } catch {
      toast.error('Failed to export submissions')
    } finally {
      setExporting(false)
    }
  }

  const clearAll = () => {
    setSearchInput('')
    setFilter(Object.fromEntries(FILTER_KEYS.map((k) => [k, ''])))
  }

  if (!data && loading) {
    return (
      <div className="ih-screen bg-gray-50 flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    )
  }

  return (
    <div className="ih-screen bg-gray-50">
      <div className="ih-page-shell">
        <button onClick={() => navigate('/ihthisabi/admin/dynamic-forms')}
          className="mb-2 inline-flex items-center gap-1.5 py-2 text-xs font-medium text-gray-500 transition-colors hover:text-gray-900 sm:text-sm">
          <ArrowLeft className="w-4 h-4" /> Back to Reports
        </button>

        {/* Which report this is — the app bar only says "Report Management",
            so the report title stays visible on phones too. */}
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="hidden text-[11px] font-semibold uppercase tracking-wider text-gray-400 lg:block">Report Submissions</p>
            <div className="flex flex-wrap items-center gap-1.5">
              <h1 className="min-w-0 max-w-full text-base font-bold leading-snug text-gray-900 [overflow-wrap:anywhere] lg:text-2xl">
                {report?.title || 'Report'}
              </h1>
              {report && report.isActive === false && <span className="ih-chip bg-gray-100 text-gray-500">Inactive</span>}
            </div>
            <p className="ih-page-subtitle">
              {pagination && pagination.total !== data.total
                ? `${pagination.total} of ${data.total} submissions match`
                : `${data?.total ?? 0} submitted`}
            </p>
          </div>
          <button onClick={handleExport} disabled={exporting || !pagination?.total}
            className="btn-primary hidden shrink-0 gap-1.5 disabled:opacity-50 lg:inline-flex">
            {exporting
              ? <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
              : <Download className="w-4 h-4" />}
            {exporting ? 'Exporting...' : 'Export CSV'}
          </button>
        </div>

        {/* Search, sort and filters */}
        <div className="ih-surface mb-3 p-2.5 sm:p-3">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="ih-filter-icon" />
              <input
                type="text"
                placeholder="Search unit, name or Rukn ID..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="ih-field h-[44px] pr-3 text-base sm:h-9 sm:text-sm"
              />
            </div>
            <button
              onClick={() => setFiltersOpen((o) => !o)}
              className={`inline-flex h-[44px] shrink-0 items-center gap-1 rounded-full px-3 text-[11px] font-medium transition-colors sm:hidden ${
                activeFilterCount > 0 ? 'bg-primary/10 text-primary' : 'text-gray-500'
              }`}
              style={activeFilterCount > 0 ? undefined : { backgroundColor: 'rgba(16,24,40,0.04)' }}
              aria-expanded={filtersOpen}
              aria-label="Sort and filters"
            >
              <SlidersHorizontal className="w-4 h-4" />
              {activeFilterCount > 0 && <span>{activeFilterCount}</span>}
              <ChevronDown className={`w-3 h-3 transition-transform duration-300 ${filtersOpen ? 'rotate-180' : ''}`} />
            </button>
            <button onClick={handleExport} disabled={exporting || !pagination?.total}
              title="Export CSV" aria-label="Export CSV"
              className="btn-primary h-[44px] w-[44px] min-h-0 shrink-0 p-0 disabled:opacity-50 sm:h-9 sm:w-9 lg:hidden">
              {exporting
                ? <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                : <Download className="w-4 h-4" />}
            </button>
          </div>

          {/* Collapsed on mobile until toggled, always shown from sm: */}
          <div className={`${filtersOpen ? 'grid' : 'hidden'} mt-2 grid-cols-2 gap-2 sm:!grid sm:grid-cols-3 lg:grid-cols-4`}>
            <div className="relative">
              <ArrowUpDown className="ih-filter-icon" />
              <select value={get('sort') || 'newest'} onChange={(e) => setFilter({ sort: e.target.value === 'newest' ? '' : e.target.value })}
                aria-label="Sort" className="ih-filter-select truncate text-[13px] sm:text-sm">
                {SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>

            {multiRole && (
              <div className="relative">
                <Users className="ih-filter-icon" />
                <select value={get('role')} onChange={(e) => setFilter({ role: e.target.value })}
                  aria-label="Role" className="ih-filter-select truncate text-[13px] sm:text-sm">
                  <option value="">All roles</option>
                  {targetRoles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r] || r}</option>)}
                </select>
              </div>
            )}

            <div className="relative">
              <MapPin className="ih-filter-icon" />
              <select value={get('district')} onChange={(e) => setFilter({ district: e.target.value, area: '', unit: '' })}
                aria-label="District" className="ih-filter-select truncate text-[13px] sm:text-sm">
                <option value="">All Districts</option>
                {facets.districts.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>

            <div className="relative">
              <MapPin className="ih-filter-icon" />
              <select value={get('area')} onChange={(e) => setFilter({ area: e.target.value, unit: '' })}
                disabled={!get('district')} aria-label="Area" className="ih-filter-select truncate text-[13px] sm:text-sm">
                <option value="">All Areas</option>
                {facets.areas.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>

            <div className="relative">
              <MapPin className="ih-filter-icon" />
              <select value={get('unit')} onChange={(e) => setFilter({ unit: e.target.value })}
                disabled={!get('area')} aria-label="Unit" className="ih-filter-select truncate text-[13px] sm:text-sm">
                <option value="">All Units</option>
                {facets.units.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>

            <div className="relative">
              <MessageSquare className="ih-filter-icon" />
              <select value={get('reply')} onChange={(e) => setFilter({ reply: e.target.value })}
                aria-label="Reply status" className="ih-filter-select truncate text-[13px] sm:text-sm">
                <option value="">All replies</option>
                <option value="replied">Replied</option>
                <option value="pending">Not replied</option>
              </select>
            </div>

            <label className="relative block">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-gray-400">From</span>
              <input type="date" value={get('from')} max={get('to') || undefined}
                onChange={(e) => setFilter({ from: e.target.value })}
                className="ih-filter-select pl-12 pr-2 text-[13px] sm:text-sm" />
            </label>

            <label className="relative block">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-gray-400">To</span>
              <input type="date" value={get('to')} min={get('from') || undefined}
                onChange={(e) => setFilter({ to: e.target.value })}
                className="ih-filter-select pl-10 pr-2 text-[13px] sm:text-sm" />
            </label>

            {(activeFilterCount > 0 || get('q')) && (
              <button onClick={clearAll}
                className="col-span-2 inline-flex items-center justify-center gap-1 rounded-full px-2 py-1.5 text-[11px] font-medium text-gray-500 transition-colors hover:text-gray-800 sm:col-span-1"
                style={{ backgroundColor: 'rgba(16,24,40,0.04)' }}>
                <CloseIcon className="w-3 h-3" />
                Clear all
              </button>
            )}
          </div>
        </div>

        {/* Results */}
        <div className={`ih-surface overflow-hidden transition-opacity ${loading ? 'opacity-60' : ''}`}>
          {submissions.length === 0 ? (
            <div className="px-4 py-8 text-center sm:py-12">
              <Inbox className="w-9 h-9 text-gray-300 mx-auto mb-2" />
              <h3 className="text-sm font-medium text-gray-900 mb-1">
                {data?.total ? 'No submissions match' : 'No submissions yet'}
              </h3>
              <p className="text-xs text-gray-500">
                {data?.total
                  ? 'Try adjusting your search or filter criteria.'
                  : 'Submissions appear here once the target users send them in.'}
              </p>
            </div>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden lg:block">
                <ResponsiveTable className="w-full table-fixed">
                  <thead className="bg-gray-50 border-b border-gray-200">
                    <tr>
                      <th className="px-4 py-2 text-left text-[11px] font-medium text-gray-500 uppercase tracking-wider w-12">#</th>
                      <th className="px-4 py-2 text-left text-[11px] font-medium text-gray-500 uppercase tracking-wider w-72">Unit / Submitted by</th>
                      <th className="px-4 py-2 text-left text-[11px] font-medium text-gray-500 uppercase tracking-wider">Location</th>
                      {multiRole && <th className="px-4 py-2 text-left text-[11px] font-medium text-gray-500 uppercase tracking-wider w-32">Role</th>}
                      <th className="px-4 py-2 text-left text-[11px] font-medium text-gray-500 uppercase tracking-wider w-28">Reply</th>
                      <th className="px-4 py-2 text-left text-[11px] font-medium text-gray-500 uppercase tracking-wider w-48">Submitted</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    {submissions.map((s, index) => (
                      <tr key={s._id} onClick={() => openSubmission(s._id)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSubmission(s._id) } }}
                        role="button" tabIndex={0} className="hover:bg-gray-50 cursor-pointer">
                        <td className="px-4 py-2.5 whitespace-nowrap text-xs text-gray-500 font-medium">{serialOf(index)}</td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center min-w-0">
                            <div className="w-8 h-8 shrink-0 bg-primary rounded-full flex items-center justify-center mr-3">
                              <span className="text-xs font-medium text-white">{rowTitle(s).charAt(0).toUpperCase()}</span>
                            </div>
                            <div className="min-w-0">
                              <div className="truncate text-sm font-semibold text-gray-900" title={rowTitle(s)}>{rowTitle(s)}</div>
                              {rowPerson(s) && <div className="truncate text-xs text-gray-500" title={rowPerson(s)}>{rowPerson(s)}</div>}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <div className="flex items-center text-xs text-gray-600 min-w-0">
                            <MapPin className="w-3.5 h-3.5 mr-1 flex-shrink-0" />
                            <span className="truncate" title={rowLocation(s)}>{rowLocation(s)}</span>
                          </div>
                        </td>
                        {multiRole && (
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <span className="ih-chip bg-gray-100 text-gray-600">{ROLE_LABEL[s.submittedRole] || s.submittedRole}</span>
                          </td>
                        )}
                        <td className="px-4 py-2.5 whitespace-nowrap"><ReplyMark replied={s.replied} /></td>
                        <td className="px-4 py-2.5 whitespace-nowrap text-xs text-gray-600">{formatDate(s.submittedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </ResponsiveTable>
              </div>

              {/* Mobile rows */}
              <div className="lg:hidden ih-list">
                {submissions.map((s, index) => (
                  <div key={s._id} onClick={() => openSubmission(s._id)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSubmission(s._id) } }}
                    role="button" tabIndex={0} className="ih-list-row ih-list-row-roomy cursor-pointer">
                    <span className="w-5 shrink-0 text-[11px] font-medium text-gray-300">{serialOf(index)}</span>
                    <div className="ih-avatar h-9 w-9 bg-gradient-to-br from-primary to-primary-700 text-white shadow-sm">
                      {rowTitle(s).charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="ih-list-title">{rowTitle(s)}</div>
                      {rowPerson(s) && <div className="mt-0.5 text-[11px] text-gray-500 leading-tight [overflow-wrap:anywhere]">{rowPerson(s)}</div>}
                      <div className="ih-list-meta mt-1 flex items-center gap-1">
                        <MapPin className="w-3 h-3 shrink-0 opacity-60" />
                        <span className="truncate">{rowLocation(s)}</span>
                      </div>
                      <div className="ih-list-meta mt-1">{formatDate(s.submittedAt)}</div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-2">
                      {multiRole && <span className="ih-chip bg-gray-100 text-gray-600">{ROLE_LABEL[s.submittedRole] || s.submittedRole}</span>}
                      <ReplyMark replied={s.replied} small />
                    </div>
                  </div>
                ))}
              </div>

              <Pagination pagination={pagination} onPageChange={(n) => setFilter({ page: String(n) })}
                loading={loading} itemLabel="submissions" />
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default ReportSubmissions
