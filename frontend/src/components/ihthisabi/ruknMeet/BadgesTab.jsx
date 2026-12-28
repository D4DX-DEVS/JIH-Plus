import React, { useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { Download, IdCard, ListChecks, TriangleAlert, UserX } from 'lucide-react'
import { api } from '../../../utils/ihthisabi/api'
import { saveBlob } from '../../../utils/ihthisabi/saveBlob'
import { isBlocked } from '../../../utils/ihthisabi/ruknMeetAttendance'
import { PLACE_LEVELS, selectedPlace } from '../../../utils/ihthisabi/ruknMeetPlaces'
import RuknPicker from '../RuknPicker'
import AttendanceMarker from './AttendanceMarker'
import PlaceBreakdown from './PlaceBreakdown'
import PlaceSelects from './PlaceSelects'
import SheetPreview from './SheetPreview'

const BADGES_PER_PAGE = 9
const POLL_MS = 1000
const MAX_POLL_FAILURES = 5

const SCOPES = [
  { key: 'all', label: 'All', more: ' members', levels: 0 },
  { key: 'district', label: 'District', levels: 1 },
  { key: 'area', label: 'Area', levels: 2 },
  { key: 'unit', label: 'Unit', levels: 3 },
  { key: 'member', label: 'Member', levels: 0 },
]

const NO_PLACE = { district: '', area: '', unit: '' }
const plural = (count, word) => `${count.toLocaleString('en-IN')} ${word}${count === 1 ? '' : 's'}`
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const BadgesTab = ({ options, onMarked, onOpenAttendance }) => {
  const [scope, setScope] = useState('all')
  const [place, setPlace] = useState(NO_PLACE)
  const [member, setMember] = useState(null)
  const [memberRow, setMemberRow] = useState(null) // the chosen member's attendance
  // { filename, id, status: starting|queued|running|downloading|completed, done, total, withoutPhoto, photoFailures }
  const [job, setJob] = useState(null)
  const [error, setError] = useState('')
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    setMemberRow(null)
    if (!member) return undefined
    let cancelled = false
    api.get('/ihthisabi/rukn-meet/attendance', { params: { search: member.ruknId, limit: 100 } })
      .then((res) => {
        if (!cancelled) setMemberRow(res.data.data.rows.find((row) => row.ruknId === member.ruknId) || null)
      })
      .catch(() => {}) // generating still refuses a member marked absent or leave
    return () => { cancelled = true }
  }, [member])

  const { levels } = SCOPES.find((s) => s.key === scope)
  // Only the levels this kind of download uses.
  const chosenPlace = useMemo(() => Object.fromEntries(
    PLACE_LEVELS.map(({ key }, i) => [key, i < levels ? place[key] : ''])
  ), [place, levels])
  const selection = scope === 'member'
    ? (member && {
        count: 1,
        absent: memberRow?.attendance === 'absent' ? 1 : 0,
        leave: memberRow?.attendance === 'leave' ? 1 : 0,
      })
    : selectedPlace(options, place, levels)
  const badgeCount = selection ? selection.count - selection.absent - selection.leave : 0
  const working = Boolean(job) && job.status !== 'completed'

  // The first members of the selection, in print order, for the preview.
  const [firstRows, setFirstRows] = useState({ rows: [], loading: true })
  const previewPlace = scope !== 'member' && badgeCount > 0
  useEffect(() => {
    if (!previewPlace) return undefined
    let cancelled = false
    setFirstRows((current) => ({ ...current, loading: true }))
    api.get('/ihthisabi/rukn-meet/attendance', { params: { ...chosenPlace, limit: 50 } })
      .then((res) => res.data.data.rows.filter((row) => !isBlocked(row.attendance)))
      .catch(() => []) // the preview shows blank badges
      .then((rows) => { if (!cancelled) setFirstRows({ rows, loading: false }) })
    return () => { cancelled = true }
  }, [previewPlace, chosenPlace, options])
  const previewMembers = useMemo(
    () => (scope === 'member' ? [memberRow || member].filter(Boolean) : firstRows.rows),
    [scope, memberRow, member, firstRows]
  )

  const filename = () => {
    const parts = scope === 'member'
      ? [member.ruknId, member.name]
      : scope === 'all' ? ['All members'] : [place.district, place.area, place.unit].slice(0, levels)
    return `Rukn Meet badges - ${parts.filter((p) => p && p !== '-').join(' - ')}.pdf`
  }

  const download = async (finished) => {
    setJob({ ...finished, status: 'downloading' })
    // No time limit: the all-members file is large on a slow connection.
    const res = await api.get(`/ihthisabi/rukn-meet/badges/${finished.id}/file`, { responseType: 'blob', timeout: 0 })
    saveBlob(res.data, finished.filename)
    setJob({ ...finished, status: 'completed' })
  }

  // Ask for progress until the file is ready. A dropped request or two on a
  // weak connection does not lose the file being prepared.
  const waitForFile = async (id, name) => {
    let failures = 0
    while (mounted.current) {
      await wait(POLL_MS)
      try {
        const { data } = await api.get(`/ihthisabi/rukn-meet/badges/${id}`)
        failures = 0
        if (data.data.status === 'failed') throw new Error('failed')
        const next = { ...data.data, filename: name }
        if (next.status === 'completed') return next
        if (mounted.current) setJob(next)
      } catch (err) {
        failures += 1
        if (err.message === 'failed' || err.response || failures >= MAX_POLL_FAILURES) throw err
      }
    }
    return null
  }

  const run = async (steps) => {
    setError('')
    try {
      await steps()
    } catch (err) {
      if (!mounted.current) return
      setJob(null)
      // A failed file download answers with a Blob, which carries no message here.
      setError(err.response?.data?.message || 'The badges could not be prepared. Please try again.')
    }
  }

  const generate = () => run(async () => {
    const name = filename()
    setJob({ status: 'starting', done: 0, total: badgeCount })
    const res = await api.post('/ihthisabi/rukn-meet/badges', { scope, ...place, ruknId: member?.ruknId })
    const finished = await waitForFile(res.data.data.id, name)
    if (!finished) return
    await download(finished)
    toast.success('Badges downloaded')
  })

  // The chosen place's first `depth` levels.
  const placeAbove = (depth) => Object.fromEntries(
    PLACE_LEVELS.map(({ key }, i) => [key, i < depth ? place[key] : ''])
  )

  const choosePlace = (depth, name) => {
    setPlace({ ...placeAbove(depth), [PLACE_LEVELS[depth].key]: name })
    // On the way down to an area or unit download, keep going down.
    changeScope(levels > depth + 1 ? scope : PLACE_LEVELS[depth].key)
  }

  const goBack = (depth) => {
    setPlace(placeAbove(depth))
    changeScope(depth ? PLACE_LEVELS[depth - 1].key : 'all')
  }

  const changeScope = (key) => {
    setScope(key)
    if (key === 'all') setPlace(NO_PLACE)
    setJob(null)
    setError('')
  }

  const percent = job?.total ? Math.round((job.done / job.total) * 100) : 0
  const progressText = {
    starting: 'Starting…',
    queued: 'Waiting for another badge file to finish…',
    running: `Preparing ${job?.done?.toLocaleString('en-IN')} of ${plural(job?.total || 0, 'badge')}`,
    downloading: 'Downloading the PDF…',
  }[job?.status]

  return (
    <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(340px,32%)] xl:gap-4">
      <div className="ih-surface overflow-hidden">
        <div className="space-y-4 p-3 sm:p-5">
          <div className="ih-pill-tabs" role="radiogroup" aria-label="Badges to download">
            {SCOPES.map((s) => (
              <button
                key={s.key}
                type="button"
                role="radio"
                aria-checked={scope === s.key}
                disabled={working}
                onClick={() => changeScope(s.key)}
                className={`ih-pill-tab disabled:opacity-60 ${scope === s.key ? 'ih-pill-tab-active' : ''}`}
              >
                <span>{s.label}{s.more && <span className="hidden sm:inline">{s.more}</span>}</span>
              </button>
            ))}
          </div>

          {levels > 0 && (
            <div className="grid gap-2 sm:grid-cols-3">
              <PlaceSelects options={options} value={place} levels={levels} disabled={working}
                onChange={(next) => { setPlace(next); setJob(null); setError('') }} />
            </div>
          )}

          {scope === 'member' && (
            <RuknPicker
              selected={member}
              onSelect={(chosen) => { setMember(chosen); setJob(null); setError('') }}
              onClear={() => { setMember(null); setJob(null) }}
            />
          )}

          {scope === 'member' && memberRow && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="text-sm font-medium text-gray-700">Attendance</span>
              <AttendanceMarker row={memberRow} onMarked={(row, attendance) => {
                setMemberRow({ ...row, attendance })
                setError('')
                if (isBlocked(attendance)) setJob(null)
                onMarked()
              }} />
            </div>
          )}

          {selection && (
            <div>
              <p className="text-2xl font-bold leading-tight tracking-tight text-gray-900 sm:text-3xl">
                {badgeCount
                  ? `${plural(badgeCount, 'badge')} on ${plural(Math.ceil(badgeCount / BADGES_PER_PAGE), 'A3 Express sheet')}`
                  : 'No badges to generate'}
              </p>
              <p className="mt-1 text-sm text-gray-500">
                Print at 100% (actual size), centred on the sheet. Each badge is 10 × 15 cm.
              </p>
              {selection.count > badgeCount && (
                <p className="mt-2 flex items-start gap-1.5 text-sm text-gray-700">
                  <UserX className="mt-0.5 h-4 w-4 shrink-0" />
                  No badge for members marked {[
                    selection.leave && `Leave (${selection.leave.toLocaleString('en-IN')})`,
                    selection.absent && `Absent (${selection.absent.toLocaleString('en-IN')})`,
                  ].filter(Boolean).join(' or ')}.
                </p>
              )}
              {selection.withoutPhoto > 0 && (
                <p className="mt-2 flex items-start gap-1.5 text-sm text-gray-700">
                  <IdCard className="mt-0.5 h-4 w-4 shrink-0" />
                  {plural(selection.withoutPhoto, 'member')} without a profile photo will get the badge design with no photo box.
                </p>
              )}
              {scope === 'all' && options.withoutId > 0 && (
                <p className="mt-2 flex items-start gap-1.5 text-sm text-amber-700">
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  {plural(options.withoutId, 'member')} without a Rukn ID cannot get a badge and will be left out.
                </p>
              )}
            </div>
          )}

          {working ? (
            <div role="status">
              <div className="h-2 overflow-hidden rounded-full bg-gray-100">
                <div className="h-full rounded-full bg-[#178582] transition-[width] duration-500" style={{ width: `${percent}%` }} />
              </div>
              <p className="mt-1.5 text-xs text-gray-600">{progressText}</p>
            </div>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="button" onClick={generate} disabled={!badgeCount} className="btn-primary gap-1.5">
                <IdCard className="h-4 w-4" />
                Generate badges
              </button>
              {scope !== 'member' && (
                <button type="button" onClick={() => onOpenAttendance(chosenPlace)} className="btn-ghost gap-1.5">
                  <ListChecks className="h-4 w-4" />
                  Mark attendance
                </button>
              )}
              {job && (
                <button type="button" onClick={() => run(() => download(job))} className="btn-ghost gap-1.5">
                  <Download className="h-4 w-4" />
                  Download again
                </button>
              )}
            </div>
          )}

          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

          {job?.status === 'completed' && job.photoFailures.length > 0 && (
            <div role="alert" className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
              <p className="font-semibold">
                The photo of {plural(job.photoFailures.length, 'member')} could not be loaded, so their badge has no photo.
                Generate their badges again:
              </p>
              <p className="mt-1 max-h-32 overflow-y-auto">
                {job.photoFailures.map((m) => `${m.name} (${m.ruknId})`).join(', ')}
              </p>
            </div>
          )}
        </div>

        {scope !== 'member' && options && (
          <PlaceBreakdown options={options} value={chosenPlace} disabled={working} onChoose={choosePlace} onBack={goBack} />
        )}
      </div>

      <SheetPreview members={previewMembers} count={badgeCount} loading={scope !== 'member' && firstRows.loading} />
    </div>
  )
}

export default BadgesTab
