import ResponsiveTable from "../../components/tables/ResponsiveTable.jsx";
import React, { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ChevronRight, FileSearch, Inbox } from 'lucide-react'
import { api, apiError } from '../../utils/members/api'
import { useAuth } from '../../contexts/members/AuthContext'
import {
  Avatar, Button, Card, EmptyState, ErrorState, FilterBar, Input, ListRow, ListSkeleton, PageHeader, Pagination, SearchInput, Select, StatusBadge, TableWrap, Th, TypeBadge, PAGE_SIZE
} from '../../components/members/ui'
import { TYPE_TONE, cx, shortDate, timeAgo } from '../../utils/members/format'
import { FORM_TYPE_LABEL, GCC_COUNTRIES, ORIGIN_REGIONS, originLabel } from '../../utils/members/constants'

const STATUS_CHIPS = [
  { value: '', label: 'All' },
  { value: 'submitted', label: 'Submitted', dot: 'bg-sky-500' },
  { value: 'in_review', label: 'In review', dot: 'bg-amber-500' },
  { value: 'approved', label: 'Approved', dot: 'bg-emerald-500' },
  { value: 'rejected', label: 'Rejected', dot: 'bg-rose-500' },
  { value: 'hold', label: 'On hold', dot: 'bg-slate-400' }
]

const SORTS = [
  { value: '', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'updated', label: 'Recently updated' },
  { value: 'stale', label: 'Least recently updated' },
  { value: 'name', label: 'Name A–Z' },
  { value: 'name_desc', label: 'Name Z–A' },
  { value: 'unit', label: 'Unit A–Z' },
  { value: 'unit_desc', label: 'Unit Z–A' }
]

const SUBMITTED_RANGES = [
  { value: '', label: 'Submitted any time' },
  { value: 'today', label: 'Submitted today' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'custom', label: 'Custom dates' }
]

// Stage filter value for applications that have left the workflow.
const NO_STAGE = '_done'

const LOCATION_LEVELS = ['district', 'area', 'unit']
// The location levels an account can still narrow by: those below its posting.
const OPEN_LEVELS = {
  state: LOCATION_LEVELS,
  mekhala: LOCATION_LEVELS,
  district: ['area', 'unit'],
  area: ['unit'],
  unit: []
}

// Every URL param the filter bar owns (search, status and the queue have their own controls).
const FILTER_KEYS = ['formType', 'stage', 'district', 'area', 'unit', 'origin', 'country', 'submitted', 'from', 'to']

/** Local midnight of a YYYY-MM-DD date, shifted by `addDays`, as ISO. */
const dayStart = (ymd, addDays = 0) => {
  const d = new Date(`${ymd}T00:00`)
  d.setDate(d.getDate() + addDays)
  return d.toISOString()
}

/** The submittedAt window a range filter stands for, in the viewer's time zone. */
function submittedWindow(range, from, to) {
  if (range === 'custom') {
    return { submittedFrom: from ? dayStart(from) : undefined, submittedTo: to ? dayStart(to, 1) : undefined }
  }
  if (!range) return {}
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  if (range !== 'today') start.setDate(start.getDate() - (Number(range) - 1))
  return { submittedFrom: start.toISOString() }
}

const chip = (active) => cx(
  'mobile-compact-control inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-semibold transition-colors',
  active
    ? 'bg-royal-600 text-white shadow-[0_2px_8px_rgba(42,75,214,0.25)]'
    : 'bg-white text-slate-600 ring-1 ring-inset ring-slate-200 hover:text-ink hover:ring-slate-300'
)

export default function ApplicationsPage() {
  const { user, isSuperAdmin } = useAuth()
  const [params, setParams] = useSearchParams()
  const [applications, setApplications] = useState([])
  const [workflows, setWorkflows] = useState([])
  const [locations, setLocations] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const formType = params.get('formType') || ''
  const status = params.get('status') || ''
  const mine = params.get('mine') || ''
  const search = params.get('search') || ''
  const origin = params.get('origin') || ''
  const country = params.get('country') || ''
  const stage = params.get('stage') || ''
  const district = params.get('district') || ''
  const area = params.get('area') || ''
  const unit = params.get('unit') || ''
  const submitted = params.get('submitted') || ''
  const from = params.get('from') || ''
  const to = params.get('to') || ''
  const sort = params.get('sort') || ''
  const page = Number(params.get('page') || 1)
  const [searchBox, setSearchBox] = useState(search)

  // The server already limits the list to the account's posting; the location
  // pickers only offer what lies inside it.
  const scopeType = isSuperAdmin ? 'state' : (user?.role?.scopeType || 'state')
  const openLevels = OPEN_LEVELS[scopeType] || []
  const myScope = user?.scope || {}
  const parentDistrict = district || myScope.district || ''
  const parentArea = area || myScope.area || ''
  const districtOptions = locations.filter(l => l.type === 'district' && (scopeType !== 'mekhala' || l.mekhala === myScope.mekhala))
  const areaOptions = parentDistrict ? locations.filter(l => l.type === 'area' && l.district === parentDistrict) : []
  const unitOptions = parentArea ? locations.filter(l => l.type === 'unit' && l.area === parentArea && l.district === parentDistrict) : []
  const levelsKey = openLevels.join(',')

  const activeCount = FILTER_KEYS.filter(key => key !== 'from' && key !== 'to' && params.get(key)).length

  const setParam = useCallback((key, value) => {
    setParams(prev => {
      const next = new URLSearchParams(prev)
      if (value) next.set(key, value)
      else next.delete(key)
      if (key !== 'page') next.delete('page')
      return next
    })
  }, [setParams])

  // Several params at once, dropping the page so the list starts over.
  const setMany = useCallback((patch) => {
    setParams(prev => {
      const next = new URLSearchParams(prev)
      Object.entries(patch).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key)))
      next.delete('page')
      return next
    })
  }, [setParams])

  // Stage keys belong to one workflow, so a new type drops a picked stage.
  const setType = (value) => setMany({ formType: value, stage: stage === NO_STAGE ? stage : '' })

  // Options carry "type|key" so picking a stage also picks its application type.
  const setStage = (value) => {
    if (!value || value === NO_STAGE) return setMany({ stage: value })
    const [type, key] = value.split('|')
    setMany({ formType: type, stage: key })
  }

  // Changing a level clears the levels below it.
  const setLocation = (level, value) => {
    const below = LOCATION_LEVELS.slice(LOCATION_LEVELS.indexOf(level) + 1)
    setMany({ [level]: value, ...Object.fromEntries(below.map(l => [l, ''])) })
  }

  const setSubmitted = (value) => setMany({ submitted: value, ...(value !== 'custom' && { from: '', to: '' }) })

  const clearAll = () => { setParams(new URLSearchParams()); setSearchBox('') }
  const filtering = Boolean(status || search || mine || activeCount)

  useEffect(() => {
    api.get('/workflows').then(({ data }) => setWorkflows(data.workflows || [])).catch(() => {})
  }, [])

  useEffect(() => {
    if (!levelsKey) return
    api.get('/admin/master-data', { params: { types: levelsKey } })
      .then(({ data }) => setLocations(data.locations || []))
      .catch(() => {})
  }, [levelsKey])

  // Debounce the search box so each keystroke doesn't hit the server, same as
  // the other list pages (FormsPage, AccountsPage, MasterDataPage).
  useEffect(() => {
    const id = setTimeout(() => setParam('search', searchBox.trim()), 350)
    return () => clearTimeout(id)
  }, [searchBox, setParam])

  const load = useCallback(() => {
    setLoading(true)
    api.get('/applications', {
      params: {
        formType, status, mine, search, origin, country, stage, district, area, unit, sort,
        ...submittedWindow(submitted, from, to),
        page, limit: PAGE_SIZE
      }
    })
      .then(({ data }) => {
        setApplications(data.applications || [])
        setTotal(data.pagination?.total || 0)
        setError('')
      })
      .catch(err => setError(apiError(err, 'Failed to load applications')))
      .finally(() => setLoading(false))
  }, [formType, status, mine, search, origin, country, stage, district, area, unit, submitted, from, to, sort, page])

  // A GCC country only narrows a GCC filter; changing the region drops it.
  const setOrigin = (value) => {
    setParams(prev => {
      const next = new URLSearchParams(prev)
      if (value) next.set('origin', value)
      else next.delete('origin')
      next.delete('country')
      next.delete('page')
      return next
    })
  }

  useEffect(load, [load])

  // Stage keys are opaque in the DB; the workflow config carries their labels.
  const stageName = (app) => {
    // An empty stage means the application has left the workflow.
    if (!app.currentStageKey) return app.status === 'rejected' ? 'Closed' : 'Completed'
    const workflow = workflows.find(w => w.formType === app.formType)
    const stage = workflow?.stages?.find(s => s.key === app.currentStageKey)
    return stage?.name || app.currentStageKey || '—'
  }

  return (
    <div>
      <PageHeader
        title="Applications"
        subtitle="Every Rukn and Karkun application in your scope."
        hideTitleOnMobile
      />

      <FilterBar
        search={
          <SearchInput
            placeholder="Search name, mobile or ID"
            value={searchBox}
            onChange={e => setSearchBox(e.target.value)}
          />
        }
        active={Boolean(search || activeCount)}
        activeCount={activeCount}
        onClear={() => {
          setMany(Object.fromEntries(FILTER_KEYS.map(key => [key, ''])))
          setSearchBox('')
        }}
      >
        <Select className="col-span-1 sm:w-36" value={formType} onChange={e => setType(e.target.value)} aria-label="Application type">
          <option value="">All types</option>
          <option value="rukn">Rukn</option>
          <option value="karkoon">Karkun</option>
        </Select>
        <Select
          className="col-span-1 sm:w-60"
          value={stage === NO_STAGE ? NO_STAGE : (stage && formType ? `${formType}|${stage}` : '')}
          onChange={e => setStage(e.target.value)}
          aria-label="Current stage"
        >
          <option value="">All stages</option>
          {workflows.filter(w => !formType || w.formType === formType).map(w => (
            <optgroup key={w.formType} label={FORM_TYPE_LABEL[w.formType] || w.formType}>
              {[...(w.stages || [])].sort((a, b) => a.order - b.order).map(s => (
                <option key={s.key} value={`${w.formType}|${s.key}`}>{s.name}</option>
              ))}
            </optgroup>
          ))}
          <option value={NO_STAGE}>Completed / closed</option>
        </Select>
        {openLevels.includes('district') && (
          <Select className="col-span-1 sm:w-44" value={district} onChange={e => setLocation('district', e.target.value)} aria-label="District">
            <option value="">All districts</option>
            {districtOptions.map(l => <option key={l._id} value={l.name}>{l.name}</option>)}
          </Select>
        )}
        {openLevels.includes('area') && (
          <Select
            className="col-span-1 sm:w-44"
            value={area}
            onChange={e => setLocation('area', e.target.value)}
            disabled={!parentDistrict}
            title={parentDistrict ? undefined : 'Pick a district first'}
            aria-label="Area"
          >
            <option value="">All areas</option>
            {areaOptions.map(l => <option key={l._id} value={l.name}>{l.name}</option>)}
          </Select>
        )}
        {openLevels.includes('unit') && (
          <Select
            className="col-span-1 sm:w-44"
            value={unit}
            onChange={e => setLocation('unit', e.target.value)}
            disabled={!parentArea}
            title={parentArea ? undefined : 'Pick an area first'}
            aria-label="Unit"
          >
            <option value="">All units</option>
            {unitOptions.map(l => <option key={l._id} value={l.name}>{l.name}</option>)}
          </Select>
        )}
        <Select className="col-span-1 sm:w-44" value={origin} onChange={e => setOrigin(e.target.value)} aria-label="Form from">
          <option value="">From anywhere</option>
          {ORIGIN_REGIONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
          <option value="none">Not recorded</option>
        </Select>
        {origin === 'gcc' && (
          <Select className="col-span-1 sm:w-40" value={country} onChange={e => setParam('country', e.target.value)} aria-label="GCC country">
            <option value="">All GCC</option>
            {GCC_COUNTRIES.map(c => <option key={c} value={c}>{c}</option>)}
          </Select>
        )}
        <Select className="col-span-1 sm:w-48" value={submitted} onChange={e => setSubmitted(e.target.value)} aria-label="Submitted">
          {SUBMITTED_RANGES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
        </Select>
        {submitted === 'custom' && (
          <label className="col-span-2 flex items-center gap-2 sm:col-span-1 sm:w-48">
            <span className="w-9 shrink-0 text-xs font-medium text-slate-500">From</span>
            <Input type="date" value={from} max={to || undefined} onChange={e => setParam('from', e.target.value)} aria-label="Submitted from" className="min-w-0" />
          </label>
        )}
        {submitted === 'custom' && (
          <label className="col-span-2 flex items-center gap-2 sm:col-span-1 sm:w-48">
            <span className="w-9 shrink-0 text-xs font-medium text-slate-500">To</span>
            <Input type="date" value={to} min={from || undefined} onChange={e => setParam('to', e.target.value)} aria-label="Submitted to" className="min-w-0" />
          </label>
        )}
      </FilterBar>

      {/* Queue toggle + status chips, one sideways-scrolling row */}
      <div className="mbr-scroll-x -mx-3 mb-3 items-center gap-1.5 px-3 sm:mx-0 sm:mb-4 sm:flex-wrap sm:px-0">
        <button type="button" aria-pressed={Boolean(mine)} onClick={() => setParam('mine', mine ? '' : '1')} className={chip(Boolean(mine))}>
          <Inbox size={15} /> Waiting on me
        </button>
        <span className="mx-1 h-5 w-px shrink-0 bg-slate-300" aria-hidden="true" />
        <div role="radiogroup" aria-label="Status" className="flex gap-1.5">
          {STATUS_CHIPS.map(option => {
            const active = option.value === status
            return (
              <button
                key={option.value || 'all'}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setParam('status', option.value)}
                className={chip(active)}
              >
                {option.dot && <span className={cx('h-1.5 w-1.5 rounded-full', active ? 'bg-white' : option.dot)} aria-hidden="true" />}
                {option.label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-1">
        <div className="flex items-center gap-3">
          <p className="text-xs font-medium text-slate-500">
            {loading ? 'Loading…' : `${total} application${total === 1 ? '' : 's'}${mine ? ' waiting on you' : ''}`}
          </p>
          {filtering && (
            <button type="button" onClick={clearAll} className="mobile-compact-control text-xs font-semibold text-royal-700 hover:underline">
              Reset all
            </button>
          )}
        </div>
        <label className="flex items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Sort</span>
          <span className="block w-48">
            <Select value={sort} onChange={e => setParam('sort', e.target.value)} aria-label="Sort applications">
              {SORTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </Select>
          </span>
        </label>
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <ListSkeleton rows={6} />
        ) : error ? (
          <ErrorState message={error} onRetry={load} />
        ) : applications.length === 0 ? (
          <EmptyState
            icon={filtering ? FileSearch : Inbox}
            title={filtering ? 'No applications match' : 'No applications yet'}
            message={filtering
              ? 'Try widening or clearing the filters.'
              : 'Applications appear here once an applicant submits through a form access link.'}
            action={filtering && <Button variant="secondary" size="sm" onClick={clearAll}>Clear filters</Button>}
          />
        ) : (
          <>
            {/* Phones and tablets: one tappable row per application */}
            <div className="divide-y divide-line lg:hidden">
              {applications.map(app => (
                <ListRow
                  key={app._id}
                  to={`/members/applications/${app._id}`}
                  leading={<Avatar name={app.applicantName} tone={TYPE_TONE[app.formType]} />}
                  title={app.applicantName || 'Unnamed applicant'}
                  meta={[
                    FORM_TYPE_LABEL[app.formType],
                    app.scope?.unit,
                    originLabel(app.origin),
                    stageName(app),
                    app.memberId && `ID ${app.memberId}`
                  ].filter(Boolean).join(' · ')}
                  trailing={
                    <>
                      <StatusBadge status={app.status} />
                      <span className="text-[11px] text-slate-400">{timeAgo(app.submittedAt)}</span>
                    </>
                  }
                />
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden lg:block">
              <TableWrap>
                <ResponsiveTable className="w-full min-w-[760px] text-sm">
                  <thead>
                    <tr>
                      <Th>Applicant</Th>
                      <Th>Type</Th>
                      <Th>Unit</Th>
                      <Th>From</Th>
                      <Th>Current stage</Th>
                      <Th>Status</Th>
                      <Th>Submitted</Th>
                      <Th />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {applications.map(app => (
                      <tr key={app._id} className="group transition-colors hover:bg-mist/70">
                        <td className="px-4 py-3 pl-5">
                          <Link to={`/members/applications/${app._id}`} className="flex items-center gap-3">
                            <Avatar name={app.applicantName} tone={TYPE_TONE[app.formType]} size="sm" />
                            <span className="min-w-0">
                              <span className="block font-semibold text-ink group-hover:text-royal-700">{app.applicantName || 'Unnamed applicant'}</span>
                              {app.memberId && <span className="block text-xs text-slate-500">ID {app.memberId}</span>}
                            </span>
                          </Link>
                        </td>
                        <td className="px-4 py-3"><TypeBadge type={app.formType} /></td>
                        <td className="px-4 py-3 text-slate-600">{app.scope?.unit || '—'}</td>
                        <td className="px-4 py-3 text-slate-600">{originLabel(app.origin) || '—'}</td>
                        <td className="px-4 py-3 text-slate-600">{stageName(app)}</td>
                        <td className="px-4 py-3"><StatusBadge status={app.status} /></td>
                        <td className="px-4 py-3 text-slate-500">{shortDate(app.submittedAt)}</td>
                        <td className="px-4 py-3 pr-5 text-right">
                          <Link
                            to={`/members/applications/${app._id}`}
                            aria-label={`Open ${app.applicantName || 'application'}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors group-hover:bg-royal-50 group-hover:text-royal-700"
                          >
                            <ChevronRight size={16} />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </ResponsiveTable>
              </TableWrap>
            </div>
          </>
        )}
      </Card>

      <Pagination page={page} total={total} onChange={p => setParam('page', String(p))} />
    </div>
  )
}
