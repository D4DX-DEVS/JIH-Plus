import React, { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, Search, SlidersHorizontal, ChevronDown, MapPin, Users, MessageSquare,
  Send, ArrowUpDown, X as CloseIcon, Inbox, Download, Phone, CheckCircle2, Clock
} from 'lucide-react'
import toast from 'react-hot-toast'
import { api } from '../../utils/ihthisabi/api'
import ResponsiveTable from '../../components/tables/ResponsiveTable.jsx'
import Pagination from '../../components/ihthisabi/Pagination'
import { REPORT_SCOPES } from '../../utils/ihthisabi/reportScopes'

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
// The pending units view only narrows by search and location.
const PENDING_FILTER_KEYS = ['q', 'district', 'area', 'unit']

// Keep the picked value listed even when the other view's data doesn't have it.
const withCurrent = (options, value) => (value && !options.includes(value) ? [value, ...options] : options)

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

const pendingFilters = (p) => {
  const req = {}
  ;['district', 'area', 'unit'].forEach((k) => { if (p.get(k)) req[k] = p.get(k) })
  if (p.get('q')) req.search = p.get('q')
  return req
}

// The admin's "Reply" is a call to action; district and unit admins can't
// reply, so they just see that no reply has come yet.
const ReplyMark = ({ replied, small, readOnly }) => (
  <span className={`inline-flex items-center gap-1 font-medium leading-none ${small ? 'text-[10px]' : 'text-[11px]'} ${
    replied ? 'text-blue-500' : readOnly ? 'text-gray-400' : 'text-amber-600'
  }`}>
    {replied || readOnly ? <MessageSquare className={small ? 'w-2.5 h-2.5' : 'w-3 h-3'} /> : <Send className={small ? 'w-2.5 h-2.5' : 'w-3 h-3'} />}
    {replied ? 'Replied' : readOnly ? 'No reply' : 'Reply'}
  </span>
)

// One report's submissions. `scope` picks the portal: the admin's covers every
// submitter; a district or unit admin's only their own district or unit.
const ReportSubmissions = ({ scope = 'admin' }) => {
  const cfg = REPORT_SCOPES[scope]
  // The admin's route names the report :formId, the other portals' :reportId
  const { formId: adminFormId, reportId } = useParams()
  const formId = reportId || adminFormId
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

  const view = get('view') === 'pending' ? 'pending' : 'submitted'

  // Pending units come back whole and are paged here, so turning a page
  // there doesn't refetch.
  const fetchKey = (() => {
    const p = new URLSearchParams(params)
    if (p.get('view') === 'pending') p.delete('page')
    return p.toString()
  })()
  useEffect(() => {
    let cancelled = false
    const p = new URLSearchParams(fetchKey)
    const pending = p.get('view') === 'pending'
    const req = pending
      ? { reportId: formId, ...pendingFilters(p) }
      : { reportId: formId, limit: PAGE_SIZE, page: p.get('page') || 1, ...apiFilters(p) }

    setLoading(true)
    api.get(`${cfg.api}${pending ? '/pending' : ''}`, { params: req })
      .then((res) => { if (!cancelled) setData({ ...res.data.data, view: pending ? 'pending' : 'submitted' }) })
      .catch((err) => { if (!cancelled) toast.error(err.response?.data?.message || 'Failed to load submissions') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [cfg.api, formId, fetchKey])

  const report = data?.report
  const unitSummary = data?.unitSummary
  // Data still belongs to the other view right after switching
  const ready = data?.view === view
  const submissions = ready && view === 'submitted' ? data.submissions : []
  const pendingUnits = ready && view === 'pending' ? data.units : []
  const pagePending = Math.max(Number(get('page')) || 1, 1)
  const pagination = view === 'pending'
    ? { current: pagePending, pages: Math.max(Math.ceil(pendingUnits.length / PAGE_SIZE), 1), total: pendingUnits.length, limit: PAGE_SIZE }
    : data?.pagination
  const pendingPage = pendingUnits.slice((pagePending - 1) * PAGE_SIZE, pagePending * PAGE_SIZE)
  const facets = data?.facets || { districts: [], areas: [], units: [] }
  const targetRoles = report?.targetRoles?.length ? report.targetRoles : ['rukn', 'unitAdmin']
  const multiRole = targetRoles.length > 1
  const viewKeys = view === 'pending' ? PENDING_FILTER_KEYS : FILTER_KEYS
  const activeFilterCount = viewKeys.filter((k) => k !== 'q' && get(k)).length
  const openSubmission = (id) => navigate(cfg.submission(id))
  const serialOf = (index) => ((pagination?.current || 1) - 1) * PAGE_SIZE + index + 1

  // Every row matching the current view's filters (and sort), not just this page.
  const handleExport = async () => {
    if (exporting) return
    setExporting(true)
    try {
      const pending = view === 'pending'
      const res = await api.get(`${cfg.api}${pending ? '/pending' : ''}/export`, {
        params: pending
          ? { reportId: formId, ...pendingFilters(params) }
          : { reportId: formId, ...apiFilters(params), tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
        responseType: 'blob'
      })
      const name = (report?.title || 'report').replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 60) || 'report'
      const url = URL.createObjectURL(res.data)
      const link = document.createElement('a')
      link.href = url
      link.download = `${name} - ${pending ? 'pending units' : 'submissions'} ${new Date().toISOString().slice(0, 10)}.csv`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
      toast.success('CSV exported')
    } catch {
      toast.error('Failed to export')
    } finally {
      setExporting(false)
    }
  }

  const clearAll = () => {
    setSearchInput('')
    setFilter(Object.fromEntries(viewKeys.map((k) => [k, ''])))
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
        <button onClick={() => navigate(cfg.list)}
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
              {view === 'pending' && unitSummary
                ? (ready && pendingUnits.length !== unitSummary.pending
                  ? `${pendingUnits.length} of ${unitSummary.pending} pending units match`
                  : `${unitSummary.pending} of ${unitSummary.expected} units haven't submitted`)
                : (ready && pagination && pagination.total !== data.total
                  ? `${pagination.total} of ${data.total} submissions match`
                  : `${data?.total ?? 0} submitted`)}
            </p>
          </div>
          <button onClick={handleExport} disabled={exporting || !ready || !pagination?.total}
            className="btn-primary hidden shrink-0 gap-1.5 disabled:opacity-50 lg:inline-flex">
            {exporting
              ? <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
              : <Download className="w-4 h-4" />}
            {exporting ? 'Exporting...' : 'Export CSV'}
          </button>
        </div>

        {/* Submitted | Pending units — only for reports unit admins submit */}
        {unitSummary && (
          <div className="ih-pill-tabs mb-3" role="tablist" aria-label="Report submission views">
            {[
              { key: 'submitted', label: 'Submitted', count: data.total, icon: CheckCircle2 },
              { key: 'pending', label: 'Pending units', count: unitSummary.pending, icon: Clock }
            ].map((tab) => {
              const Icon = tab.icon
              return (
                <button key={tab.key} type="button" role="tab" aria-selected={view === tab.key}
                  onClick={() => setFilter({ view: tab.key === 'pending' ? 'pending' : '' })}
                  className={`ih-pill-tab ${view === tab.key ? 'ih-pill-tab-active' : ''}`}>
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.label} · {tab.count}</span>
                </button>
              )
            })}
          </div>
        )}

        {/* Search, sort and filters */}
        <div className="ih-surface mb-3 p-2.5 sm:p-3">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="ih-filter-icon" />
              <input
                type="text"
                placeholder={cfg.searchPlaceholder}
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
            <button onClick={handleExport} disabled={exporting || !ready || !pagination?.total}
              title="Export CSV" aria-label="Export CSV"
              className="btn-primary h-[44px] w-[44px] min-h-0 shrink-0 p-0 disabled:opacity-50 sm:h-9 sm:w-9 lg:hidden">
              {exporting
                ? <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                : <Download className="w-4 h-4" />}
            </button>
          </div>

          {/* Collapsed on mobile until toggled, always shown from sm: */}
          <div className={`${filtersOpen ? 'grid' : 'hidden'} mt-2 grid-cols-2 gap-2 sm:!grid sm:grid-cols-3 lg:grid-cols-4`}>
            {view === 'submitted' && (
              <div className="relative">
                <ArrowUpDown className="ih-filter-icon" />
                <select value={get('sort') || 'newest'} onChange={(e) => setFilter({ sort: e.target.value === 'newest' ? '' : e.target.value })}
                  aria-label="Sort" className="ih-filter-select truncate text-[13px] sm:text-sm">
                  {SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
            )}

            {view === 'submitted' && multiRole && (
              <div className="relative">
                <Users className="ih-filter-icon" />
                <select value={get('role')} onChange={(e) => setFilter({ role: e.target.value })}
                  aria-label="Role" className="ih-filter-select truncate text-[13px] sm:text-sm">
                  <option value="">All roles</option>
                  {targetRoles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r] || r}</option>)}
                </select>
              </div>
            )}

            {cfg.levels.includes('district') && (
              <div className="relative">
                <MapPin className="ih-filter-icon" />
                <select value={get('district')} onChange={(e) => setFilter({ district: e.target.value, area: '', unit: '' })}
                  aria-label="District" className="ih-filter-select truncate text-[13px] sm:text-sm">
                  <option value="">All Districts</option>
                  {withCurrent(facets.districts, get('district')).map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
            )}

            {cfg.levels.includes('area') && (
              <div className="relative">
                <MapPin className="ih-filter-icon" />
                <select value={get('area')} onChange={(e) => setFilter({ area: e.target.value, unit: '' })}
                  disabled={cfg.levels.includes('district') && !get('district')} aria-label="Area"
                  className="ih-filter-select truncate text-[13px] sm:text-sm">
                  <option value="">All Areas</option>
                  {withCurrent(facets.areas, get('area')).map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </div>
            )}

            {cfg.levels.includes('unit') && (
              <div className="relative">
                <MapPin className="ih-filter-icon" />
                <select value={get('unit')} onChange={(e) => setFilter({ unit: e.target.value })}
                  disabled={!get('area')} aria-label="Unit" className="ih-filter-select truncate text-[13px] sm:text-sm">
                  <option value="">All Units</option>
                  {withCurrent(facets.units, get('unit')).map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </div>
            )}

            {view === 'submitted' && (
              <>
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
              </>
            )}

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
          {!ready ? (
            <div className="flex items-center justify-center py-16">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
            </div>
          ) : view === 'pending' ? (
            pendingUnits.length === 0 ? (
              <div className="px-4 py-8 text-center sm:py-12">
                <CheckCircle2 className="w-9 h-9 text-green-300 mx-auto mb-2" />
                <h3 className="text-sm font-medium text-gray-900 mb-1">
                  {unitSummary?.pending ? 'No pending units match' : 'Every unit has submitted'}
                </h3>
                <p className="text-xs text-gray-500">
                  {unitSummary?.pending
                    ? 'Try adjusting your search or filter criteria.'
                    : 'All active unit admins have sent this report in.'}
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
                        <th className="px-4 py-2 text-left text-[11px] font-medium text-gray-500 uppercase tracking-wider w-72">Unit / Unit admin</th>
                        <th className="px-4 py-2 text-left text-[11px] font-medium text-gray-500 uppercase tracking-wider">Location</th>
                        <th className="px-4 py-2 text-left text-[11px] font-medium text-gray-500 uppercase tracking-wider w-40">Contact</th>
                        <th className="px-4 py-2 text-left text-[11px] font-medium text-gray-500 uppercase tracking-wider w-32">Status</th>
                      </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-gray-200">
                      {pendingPage.map((u, index) => (
                        <tr key={u._id} className="hover:bg-gray-50">
                          <td className="px-4 py-2.5 whitespace-nowrap text-xs text-gray-500 font-medium">{serialOf(index)}</td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center min-w-0">
                              <div className="w-8 h-8 shrink-0 bg-red-100 rounded-full flex items-center justify-center mr-3">
                                <span className="text-xs font-medium text-red-600">{(u.unit || u.name || '?').charAt(0).toUpperCase()}</span>
                              </div>
                              <div className="min-w-0">
                                <div className="truncate text-sm font-semibold text-gray-900" title={u.unit}>{u.unit || 'Unknown unit'}</div>
                                <div className="truncate text-xs text-gray-500">{[u.name, u.ruknId].filter(Boolean).join(' · ')}</div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <div className="flex items-center text-xs text-gray-600 min-w-0">
                              <MapPin className="w-3.5 h-3.5 mr-1 flex-shrink-0" />
                              <span className="truncate">{[u.district, u.area].filter(Boolean).join(' - ') || '—'}</span>
                            </div>
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap text-xs">
                            {u.contactNo
                              ? <a href={`tel:${u.contactNo.replace(/[^\d+]/g, '')}`} className="text-primary hover:underline">{u.contactNo}</a>
                              : <span className="text-gray-400">—</span>}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            {u.draft
                              ? <span className="ih-chip ih-chip-dot bg-amber-50 text-amber-700">Draft saved</span>
                              : <span className="ih-chip ih-chip-dot bg-red-50 text-red-600">Not submitted</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </ResponsiveTable>
                </div>

                {/* Mobile rows */}
                <div className="lg:hidden ih-list">
                  {pendingPage.map((u, index) => (
                    <div key={u._id} className="ih-list-row ih-list-row-roomy">
                      <span className="w-5 shrink-0 text-[11px] font-medium text-gray-300">{serialOf(index)}</span>
                      <div className="ih-avatar h-9 w-9 bg-red-100 text-red-600">
                        {(u.unit || u.name || '?').charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="ih-list-title">{u.unit || 'Unknown unit'}</div>
                        <div className="mt-0.5 text-[11px] text-gray-500 leading-tight [overflow-wrap:anywhere]">
                          {[u.name, u.ruknId].filter(Boolean).join(' · ')}
                        </div>
                        <div className="ih-list-meta mt-1 flex items-center gap-1">
                          <MapPin className="w-3 h-3 shrink-0 opacity-60" />
                          <span className="truncate">{[u.district, u.area].filter(Boolean).join(' - ') || '—'}</span>
                        </div>
                        {u.draft && <span className="ih-chip ih-chip-dot mt-1.5 bg-amber-50 text-amber-700">Draft saved</span>}
                      </div>
                      {u.contactNo && (
                        <a href={`tel:${u.contactNo.replace(/[^\d+]/g, '')}`} aria-label={`Call ${u.name || u.unit}`}
                          className="ih-icon-btn bg-green-50 text-green-700">
                          <Phone className="w-4 h-4" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>

                <Pagination pagination={pagination} onPageChange={(n) => setFilter({ page: String(n) })}
                  itemLabel="units" />
              </>
            )
          ) : submissions.length === 0 ? (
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
                        <td className="px-4 py-2.5 whitespace-nowrap"><ReplyMark replied={s.replied} readOnly={scope !== 'admin'} /></td>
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
                      <ReplyMark replied={s.replied} small readOnly={scope !== 'admin'} />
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
