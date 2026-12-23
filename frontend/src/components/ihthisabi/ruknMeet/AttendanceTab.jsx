import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { Download, FileSpreadsheet, RefreshCw, Search } from 'lucide-react'
import ResponsiveTable from '../../tables/ResponsiveTable.jsx'
import { useRuknPhotos } from '../../../hooks/useRuknPhotos'
import { api } from '../../../utils/ihthisabi/api'
import { ATTENDANCE } from '../../../utils/ihthisabi/ruknMeetAttendance'
import { saveBlob } from '../../../utils/ihthisabi/saveBlob'
import ConfirmationModal from '../ConfirmationModal'
import Pagination from '../Pagination'
import RuknPhoto from '../RuknPhoto'
import AttendanceMarker from './AttendanceMarker'
import PlaceSelects from './PlaceSelects'

const MARKS = [...ATTENDANCE, { key: 'unmarked', label: 'Unmarked' }]
const MARK_COLORS = { present: 'bg-green-600', absent: 'bg-red-600', leave: 'bg-amber-400', unmarked: 'bg-gray-300' }
const markLabel = (key) => MARKS.find((mark) => mark.key === key)?.label

const STAGES = [
  { key: 'noBadge', label: 'No badge', chip: 'bg-gray-100 text-gray-500' },
  { key: 'badge', label: 'Badge generated', chip: 'bg-violet-50 text-violet-700' },
  { key: 'checkedIn', label: 'Checked in', chip: 'bg-green-50 text-green-700' },
  { key: 'checkedOut', label: 'Checked out', chip: 'bg-blue-50 text-blue-700' },
]
// Members who have checked in are Present and cannot be marked otherwise.
const MARKABLE_STAGES = ['noBadge', 'badge']

// Table columns that replace the combined Place column on wide screens.
const WIDE = 'hidden xl:table-cell'

const EXPORTS = [
  { format: 'xlsx', label: 'Excel', icon: FileSpreadsheet },
  { format: 'csv', label: 'CSV', icon: Download },
]

const number = (value) => value.toLocaleString('en-IN')
const members = (count) => `${number(count)} member${count === 1 ? '' : 's'}`

const timeText = (value) => new Date(value).toLocaleString('en-IN', {
  day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata'
})

const Avatar = ({ row, photoUrl }) => (
  <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#02075D]/[0.07] text-sm font-semibold text-[#02075D]/70">
    <RuknPhoto url={photoUrl} fallback={(row.name || '?').charAt(0).toUpperCase()} />
  </span>
)

const StageInfo = ({ row }) => {
  const { label, chip } = STAGES.find((stage) => stage.key === row.stage)
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className={`ih-chip ih-chip-dot ${chip}`}>{label}</span>
      {row.checkInAt && (
        <span className="text-[11px] leading-tight text-gray-500">
          In {timeText(row.checkInAt)}{row.checkOutAt && <><br />Out {timeText(row.checkOutAt)}</>}
        </span>
      )}
    </div>
  )
}

const AttendanceTab = ({ options }) => {
  const [params] = useSearchParams() // the Badges tab opens this one on its chosen place
  const [place, setPlace] = useState({
    district: params.get('district') || '',
    area: params.get('area') || '',
    unit: params.get('unit') || '',
  })
  const [attendance, setAttendance] = useState('')
  const [stage, setStage] = useState('')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState('')
  const [bulkMark, setBulkMark] = useState('') // waiting for confirmation
  const [bulkSaving, setBulkSaving] = useState(false)
  const latestRequest = useRef(0)

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300)
    return () => clearTimeout(timer)
  }, [search])

  const load = useCallback(async (page = 1) => {
    const request = ++latestRequest.current
    setLoading(true)
    setError('')
    try {
      const res = await api.get('/ihthisabi/rukn-meet/attendance', {
        params: { ...place, attendance, stage, search: debouncedSearch, page, limit: 20 }
      })
      if (request !== latestRequest.current) return // a newer filter is loading
      setData(res.data.data)
    } catch (err) {
      if (request !== latestRequest.current) return
      setError(err.response?.data?.message || 'Could not load the attendance list. Please try again.')
    } finally {
      if (request === latestRequest.current) setLoading(false)
    }
  }, [place, attendance, stage, debouncedSearch])

  useEffect(() => { load(1) }, [load])

  // Update the row where it is. Reloading would drop it from a filtered list and
  // slide the next member under the finger that just tapped.
  const onMarked = (row, mark) => setData((current) => {
    const before = row.attendance || 'unmarked'
    const after = mark || 'unmarked'
    const listed = (key) => (!attendance || attendance === key ? 1 : 0)
    const change = listed(after) - listed(before)
    const { attendanceCounts, stageCounts, pagination } = current
    return {
      rows: current.rows.map((r) => (r.ruknId === row.ruknId ? { ...r, attendance: mark } : r)),
      attendanceCounts: {
        ...attendanceCounts,
        [before]: attendanceCounts[before] - 1,
        [after]: attendanceCounts[after] + 1,
      },
      stageCounts: {
        ...stageCounts,
        all: stageCounts.all + change,
        [row.stage]: stageCounts[row.stage] + change,
      },
      pagination: { ...pagination, total: pagination.total + change },
    }
  })

  const markAll = async () => {
    setBulkSaving(true)
    try {
      const res = await api.put('/ihthisabi/rukn-meet/attendance', {
        attendance: bulkMark === 'unmarked' ? null : bulkMark,
        filter: { ...place, attendance, stage, search: debouncedSearch }
      })
      toast.success(`${members(res.data.data.marked)} marked ${markLabel(bulkMark)}`)
      setBulkMark('')
      load(1)
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not mark attendance. Please try again.')
    } finally {
      setBulkSaving(false)
    }
  }

  const exportList = async (format) => {
    setExporting(format)
    try {
      const res = await api.get('/ihthisabi/rukn-meet/attendance/export', {
        params: { ...place, attendance, stage, search: debouncedSearch, format },
        responseType: 'blob'
      })
      saveBlob(res.data, `Rukn Meet attendance ${new Date().toLocaleDateString('en-CA')}.${format}`)
      toast.success('Attendance list exported')
    } catch {
      toast.error('Could not export the attendance list')
    } finally {
      setExporting('')
    }
  }

  const rows = data?.rows || []
  const photoOf = useRuknPhotos(useMemo(() => (data?.rows || []).map((row) => row.ruknId), [data]))
  const counts = data?.attendanceCounts
  const page = data?.pagination?.current || 1
  const markable = data
    ? MARKABLE_STAGES.filter((key) => !stage || stage === key).reduce((sum, key) => sum + data.stageCounts[key], 0)
    : 0

  return (
    <div>
      <div className="ih-surface mb-3 overflow-hidden lg:mb-4">
        <div className="grid grid-cols-5 divide-x divide-gray-200" role="radiogroup" aria-label="Attendance">
          {[{ key: '', label: 'All' }, ...MARKS].map(({ key, label }) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={attendance === key}
              onClick={() => setAttendance(key)}
              className={`min-w-0 px-1 py-2.5 text-center transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#178582] sm:px-5 sm:py-4 sm:text-left ${
                attendance === key ? 'bg-[#02075D] text-white' : 'text-gray-900 hover:bg-gray-50'
              }`}
            >
              <span className="block text-lg font-bold leading-none tabular-nums tracking-tight sm:text-3xl">
                {counts ? number(counts[key || 'all']) : '–'}
              </span>
              <span className={`mt-1.5 flex items-center justify-center gap-1.5 text-[11px] leading-none sm:justify-start sm:text-sm ${attendance === key ? 'text-white/85' : 'text-gray-600'}`}>
                {key && <span className={`hidden h-2 w-2 rounded-full sm:block ${MARK_COLORS[key]}`} />}
                {label}
              </span>
            </button>
          ))}
        </div>
        <div className="flex h-1.5 bg-gray-100" aria-hidden="true">
          {counts?.all > 0 && MARKS.map(({ key }) => (
            <span key={key} className={MARK_COLORS[key]} style={{ width: `${(counts[key] / counts.all) * 100}%` }} />
          ))}
        </div>
      </div>

      <div className="ih-surface mb-3 flex flex-col gap-2 p-2 sm:p-3 lg:mb-4 2xl:flex-row 2xl:items-center">
        <div className="flex flex-wrap items-center gap-2 2xl:contents">
          <div className="relative min-w-0 flex-1 basis-full sm:basis-0">
            <Search className="ih-filter-icon" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or Rukn ID"
              className="ih-field h-[44px] pr-3 text-base sm:h-9 sm:text-sm"
            />
          </div>
          {EXPORTS.map(({ format, label, icon }) => (
            <button key={format} type="button" onClick={() => exportList(format)}
              disabled={Boolean(exporting) || !data?.pagination.total}
              className="btn-outline flex-1 gap-1.5 sm:flex-none 2xl:order-2">
              {React.createElement(icon, { className: 'h-4 w-4' })}
              {exporting === format ? 'Exporting…' : label}
            </button>
          ))}
          <button type="button" onClick={() => load(page)} disabled={loading} title="Refresh" aria-label="Refresh"
            className="ih-icon-btn h-[44px] w-[44px] hover:bg-gray-100 hover:text-gray-700 2xl:order-3">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4 2xl:order-1 2xl:flex-[2.4]">
          <PlaceSelects options={options} value={place} onChange={setPlace} optional />
          <select value={stage} onChange={(e) => setStage(e.target.value)} aria-label="Badge status" className="ih-filter-select pl-3">
            <option value="">Any badge status</option>
            {STAGES.map(({ key, label }) => (
              <option key={key} value={key}>{label}{data ? ` (${number(data.stageCounts[key])})` : ''}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="ih-surface overflow-hidden">
        {data && !error && (
          <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-3 py-2 sm:px-4">
            <p className="text-sm font-medium text-gray-700">{members(data.pagination.total)}</p>
            <select
              value=""
              onChange={(e) => setBulkMark(e.target.value)}
              disabled={loading || !markable}
              aria-label="Mark all listed members"
              className="ih-filter-select !w-auto max-w-[60%] pl-3"
            >
              <option value="">Mark all as…</option>
              {MARKS.filter(({ key }) => key !== attendance).map(({ key, label }) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </div>
        )}
        {error ? (
          <div role="alert" className="px-4 py-8 text-center text-sm text-red-600">
            {error}
            <button type="button" onClick={() => load(page)} className="ml-2 font-medium underline">Retry</button>
          </div>
        ) : rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-gray-500">{loading ? 'Loading attendance…' : 'No members found'}</p>
        ) : (
          <div className={`transition-opacity ${loading ? 'opacity-60' : ''}`}>
            {/* Mobile: one block per member */}
            <div className="ih-list lg:hidden">
              {rows.map((row) => (
                <div key={row.ruknId} className="space-y-2 px-3 py-3 sm:px-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar row={row} photoUrl={photoOf(row.ruknId)?.url} />
                      <div className="min-w-0">
                        <div className="ih-list-title">{row.name}</div>
                        <div className="ih-list-meta mt-0.5">
                          {[row.ruknId, row.unit, row.district].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                    </div>
                    <StageInfo row={row} />
                  </div>
                  <AttendanceMarker row={row} onMarked={onMarked} />
                </div>
              ))}
            </div>

            {/* Desktop: table */}
            <div className="hidden lg:block lg:overflow-x-auto">
              <ResponsiveTable className="ih-table-compact w-full min-w-full divide-y divide-gray-200 text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    {[
                      ['Member'], ['Rukn ID', WIDE], ['Unit', WIDE], ['Area', WIDE], ['District', WIDE],
                      ['Place', 'xl:hidden'], ['Attendance'], ['Badge status']
                    ].map(([label, only = '']) => (
                      <th key={label} className={`px-4 py-3 text-left text-xs font-semibold text-gray-600 ${only}`}>
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {rows.map((row) => (
                    <tr key={row.ruknId} className="hover:bg-gray-50">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-3">
                          <Avatar row={row} photoUrl={photoOf(row.ruknId)?.url} />
                          <div className="min-w-0">
                            <div className="font-semibold text-gray-900">{row.name}</div>
                            <div className="text-xs text-gray-500 xl:hidden">{row.ruknId}</div>
                          </div>
                        </div>
                      </td>
                      <td className={`px-4 py-2.5 tabular-nums text-gray-600 ${WIDE}`}>{row.ruknId}</td>
                      <td className={`px-4 py-2.5 text-gray-600 ${WIDE}`}>{row.unit || '-'}</td>
                      <td className={`px-4 py-2.5 text-gray-600 ${WIDE}`}>{row.area || '-'}</td>
                      <td className={`px-4 py-2.5 text-gray-600 ${WIDE}`}>{row.district || '-'}</td>
                      <td className="px-4 py-2.5 text-gray-600 xl:hidden">
                        <div>{row.unit || '-'}</div>
                        <div className="text-xs text-gray-500">{[row.area, row.district].filter(Boolean).join(', ')}</div>
                      </td>
                      <td className="px-4 py-2.5"><AttendanceMarker row={row} onMarked={onMarked} /></td>
                      <td className="px-4 py-2.5"><StageInfo row={row} /></td>
                    </tr>
                  ))}
                </tbody>
              </ResponsiveTable>
            </div>
          </div>
        )}
        <Pagination pagination={data?.pagination} onPageChange={load} loading={loading} itemLabel="members" />
      </div>

      <ConfirmationModal
        isOpen={Boolean(bulkMark)}
        onClose={() => setBulkMark('')}
        onConfirm={markAll}
        title={`Mark ${members(markable)} as ${markLabel(bulkMark)}?`}
        message={`This changes everyone matching the current filters, on every page. ${
          bulkMark === 'absent' || bulkMark === 'leave'
            ? `${markLabel(bulkMark)} members cannot get a badge. `
            : ''
        }Anyone who has checked in stays Present.`}
        confirmText={`Mark ${markLabel(bulkMark)}`}
        variant="warning"
        isLoading={bulkSaving}
      />
    </div>
  )
}

export default AttendanceTab
