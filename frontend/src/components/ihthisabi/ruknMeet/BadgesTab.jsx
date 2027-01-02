import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { Download, IdCard, ListChecks, TriangleAlert, UserX } from 'lucide-react'
import { api } from '../../../utils/ihthisabi/api'
import { saveBlob } from '../../../utils/ihthisabi/saveBlob'
import { isBlocked } from '../../../utils/ihthisabi/ruknMeetAttendance'
import { PLACE_LEVELS, selectedPlace } from '../../../utils/ihthisabi/ruknMeetPlaces'
import AttendanceMarker from './AttendanceMarker'
import MemberPicker from './MemberPicker'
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
  { key: 'member', label: 'Member', more: 's', levels: 0 },
]

const NO_PLACE = { district: '', area: '', unit: '' }
const plural = (count, word) => `${count.toLocaleString('en-IN')} ${word}${count === 1 ? '' : 's'}`
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const BadgesTab = ({ options, onMarked, onOpenAttendance }) => {
  const [scope, setScope] = useState('all')
  const [place, setPlace] = useState(NO_PLACE)
  const [members, setMembers] = useState(null) // everyone, in print order
  const [membersError, setMembersError] = useState('')
  const [ticked, setTicked] = useState(() => new Set()) // Rukn IDs
  // { filename, leftOut, id, status: starting|queued|running|downloading|completed, done, total, withoutPhoto, photoFailures }
  const [job, setJob] = useState(null)
  const [error, setError] = useState('')
  const mounted = useRef(true)
  const latestMembers = useRef(0)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const loadMembers = useCallback(async () => {
    const request = ++latestMembers.current
    setMembersError('')
    try {
      const res = await api.get('/ihthisabi/rukn-meet/members')
      if (request === latestMembers.current) setMembers(res.data.data.members)
    } catch (err) {
      if (request !== latestMembers.current) return
      setMembersError(err.response?.data?.message || 'Could not load the members. Please try again.')
    }
  }, [])

  // Reloaded with the options: attendance marked meanwhile changes who can be ticked.
  const choosing = scope === 'member'
  useEffect(() => { if (choosing) loadMembers() }, [choosing, options, loadMembers])

  // The ticked members who can have a badge, in print order.
  const chosen = useMemo(() => (members || []).filter((member) => (
    ticked.has(member.ruknId) && !isBlocked(member.attendance)
  )), [members, ticked])
  const chosenIds = useMemo(() => new Set(chosen.map((member) => member.ruknId)), [chosen])

  const { levels } = SCOPES.find((s) => s.key === scope)
  // Only the levels this kind of download uses.
  const chosenPlace = useMemo(() => Object.fromEntries(
    PLACE_LEVELS.map(({ key }, i) => [key, i < levels ? place[key] : ''])
  ), [place, levels])
  const selection = choosing
    ? { count: chosen.length, absent: 0, leave: 0, withoutPhoto: chosen.filter((member) => !member.hasPhoto).length }
    : selectedPlace(options, place, levels)
  const badgeCount = selection ? selection.count - selection.absent - selection.leave : 0
  const working = Boolean(job) && job.status !== 'completed'

  // The first members of the selection, in print order, for the preview.
  const [firstRows, setFirstRows] = useState({ rows: [], loading: true })
  const previewPlace = !choosing && badgeCount > 0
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
    () => (choosing ? chosen.slice(0, BADGES_PER_PAGE) : firstRows.rows),
    [choosing, chosen, firstRows]
  )

  const filename = (count) => {
    const parts = choosing
      ? (chosen.length === 1 ? [chosen[0].ruknId, chosen[0].name] : [plural(count, 'member')])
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
  const waitForFile = async (id, details) => {
    let failures = 0
    while (mounted.current) {
      await wait(POLL_MS)
      try {
        const { data } = await api.get(`/ihthisabi/rukn-meet/badges/${id}`)
        failures = 0
        if (data.data.status === 'failed') throw new Error('failed')
        const next = { ...data.data, ...details }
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
    setJob({ status: 'starting', done: 0, total: badgeCount })
    const res = await api.post('/ihthisabi/rukn-meet/badges', choosing
      ? { scope, ruknIds: [...chosenIds] }
      : { scope, ...place })
    const { id, total } = res.data.data
    // Someone else may have marked or deactivated a ticked member meanwhile.
    const finished = await waitForFile(id, { filename: filename(total), leftOut: choosing ? badgeCount - total : 0 })
    if (!finished) return
    await download(finished)
    toast.success('Badges downloaded')
    if (choosing) loadMembers() // they now have a badge
  })

  const markMember = (row, attendance) => {
    setMembers((current) => current.map((member) => (
      member.ruknId === row.ruknId ? { ...member, attendance } : member
    )))
    setError('')
    if (isBlocked(attendance)) setJob(null)
    onMarked()
  }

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

  const actions = (
    <>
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
            {choosing && badgeCount ? `Generate ${plural(badgeCount, 'badge')}` : 'Generate badges'}
          </button>
          {!choosing && (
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

      {job?.status === 'completed' && job.leftOut > 0 && (
        <p role="alert" className="text-sm text-amber-700">
          {plural(job.leftOut, 'selected member')} left out: marked Absent or Leave, or no longer active.
        </p>
      )}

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
    </>
  )

  return (
    <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(340px,32%)] xl:gap-4">
      <div className="ih-surface overflow-clip">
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

          {selection && (
            <div>
              <p className="text-2xl font-bold leading-tight tracking-tight text-gray-900 sm:text-3xl">
                {badgeCount
                  ? `${plural(badgeCount, 'badge')} on ${plural(Math.ceil(badgeCount / BADGES_PER_PAGE), 'A3 Express sheet')}`
                  : choosing ? 'Tick the members to print' : 'No badges to generate'}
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

          {!choosing && actions}
        </div>

        {!choosing && options && (
          <PlaceBreakdown options={options} value={chosenPlace} disabled={working} onChoose={choosePlace} onBack={goBack} />
        )}

        {choosing && membersError && (
          <p role="alert" className="border-t border-gray-200 px-4 py-8 text-center text-sm text-red-600">
            {membersError}
            <button type="button" onClick={loadMembers} className="ml-2 font-medium underline">Try again</button>
          </p>
        )}
        {choosing && !members && !membersError && (
          <p role="status" className="border-t border-gray-200 px-4 py-10 text-center text-sm text-gray-500">Loading members…</p>
        )}
        {choosing && members && (
          <>
            <MemberPicker
              members={members}
              options={options}
              selected={chosenIds}
              onChange={(next) => { setTicked(next); setJob(null); setError('') }}
              onMarked={markMember}
              disabled={working}
            />
            {/* On phones it reaches a little under the bottom menu, so no list shows between the two. */}
            <div className="sticky bottom-0 z-10 space-y-2 border-t border-gray-200 bg-white p-3 max-lg:-bottom-2 max-lg:pb-6 sm:px-5">
              {chosen.length === 1 && !working && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <span className="min-w-0 text-sm font-medium text-gray-700 [overflow-wrap:anywhere]">Attendance of {chosen[0].name}</span>
                  <AttendanceMarker row={chosen[0]} onMarked={markMember} />
                </div>
              )}
              {actions}
            </div>
          </>
        )}
      </div>

      <SheetPreview members={previewMembers} count={badgeCount} loading={!choosing && firstRows.loading} />
    </div>
  )
}

export default BadgesTab
