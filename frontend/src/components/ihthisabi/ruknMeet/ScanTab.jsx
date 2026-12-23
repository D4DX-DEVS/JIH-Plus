import React, { useCallback, useEffect, useRef, useState } from 'react'
import QrScanner from 'qr-scanner'
import { CircleCheck, CircleX, LogIn, LogOut, TriangleAlert } from 'lucide-react'
import { api } from '../../../utils/ihthisabi/api'
import { ATTENDANCE, isBlocked } from '../../../utils/ihthisabi/ruknMeetAttendance'
import RuknPhoto from '../RuknPhoto'

// The registration QR's prefix (CODE_PREFIX in backend routes/ihthisabi/ruknMeet.js).
const CODE_PREFIX = 'JIHRM-'
// A badge still in front of the camera is not scanned again until it has been
// out of view this long, so one pass never reads as a second scan.
const SAME_BADGE_GAP_MS = 3000

const ACTIONS = [
  { key: 'checkIn', label: 'Check in', icon: LogIn, active: 'bg-green-600 text-white' },
  { key: 'checkOut', label: 'Check out', icon: LogOut, active: 'bg-blue-700 text-white' },
]

const timeText = (value) => new Date(value).toLocaleString('en-IN', {
  day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata'
})

// Someone marked Absent or Leave who came anyway.
const changedMark = ({ marked }) => (isBlocked(marked)
  ? `. Was marked ${ATTENDANCE.find((a) => a.key === marked).label}, now Present.`
  : '')

const OUTCOMES = {
  checkedIn: { tone: 'good', title: 'Checked in', note: (r) => timeText(r.checkInAt) + changedMark(r) },
  checkedOut: { tone: 'good', title: 'Checked out', note: (r) => timeText(r.checkOutAt) },
  alreadyCheckedIn: {
    tone: 'warn',
    title: 'Already checked in',
    note: (r) => `Checked in at ${timeText(r.checkInAt)}${r.checkOutAt ? `, checked out at ${timeText(r.checkOutAt)}` : ''}`
  },
  alreadyCheckedOut: { tone: 'warn', title: 'Already checked out', note: (r) => `Checked out at ${timeText(r.checkOutAt)}` },
  notCheckedIn: { tone: 'bad', title: 'Not checked in', note: () => 'This badge was never checked in, so it cannot be checked out.' },
  inactive: { tone: 'bad', title: 'Not an active member', note: () => 'This member is no longer active in the portal.' },
  unknown: { tone: 'bad', title: 'Badge not recognised', note: () => 'This QR does not belong to any member.' },
  failed: { tone: 'bad', title: 'Scan not confirmed', note: () => 'Could not reach the server. Move the badge away and scan it again.' },
}

const TONES = {
  good: { box: 'bg-green-600 text-white', Icon: CircleCheck },
  warn: { box: 'bg-amber-400 text-gray-900', Icon: TriangleAlert },
  bad: { box: 'bg-red-600 text-white', Icon: CircleX },
}

const cameraMessage = (error) => {
  const text = String(error?.name || error)
  if (/NotAllowed|Permission/i.test(text)) return 'Camera access is blocked. Allow the camera for this site in your browser settings, then try again.'
  if (/NotFound|Camera not found/i.test(text)) return 'No camera was found on this device.'
  return 'The camera could not be started. Close other apps using it, then try again.'
}

const ScanResult = ({ result }) => {
  const { tone, title, note } = OUTCOMES[result.outcome]
  const { box, Icon } = TONES[tone]
  const { member } = result
  return (
    <div className="ih-surface overflow-hidden">
      <div className={`flex items-center gap-3 px-4 py-4 lg:gap-5 lg:px-6 lg:py-6 ${box}`}>
        <Icon className="h-9 w-9 shrink-0 lg:h-14 lg:w-14" />
        <div className="min-w-0">
          <p className="text-xl font-bold leading-tight lg:text-4xl">{title}</p>
          <p className="mt-0.5 text-sm leading-snug lg:mt-1 lg:text-base">{note(result)}</p>
        </div>
      </div>
      {member && (
        <div className="flex items-center gap-3 p-4 lg:gap-6 lg:p-6">
          <div className="flex h-24 w-20 lg:h-60 lg:w-48 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gray-100 text-2xl font-semibold text-gray-400">
            <RuknPhoto url={member.photoUrl} fallback={(member.name || '?').charAt(0).toUpperCase()} />
          </div>
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="text-lg font-bold leading-tight text-gray-900 lg:text-3xl">{member.name || 'Deleted member'}</p>
            <p className="mt-1 text-sm text-gray-600 lg:mt-3 lg:text-lg">Rukn ID {member.ruknId}</p>
            <p className="text-sm text-gray-600 lg:text-lg">{[member.unit, member.area, member.district].filter(Boolean).join(', ')}</p>
          </div>
        </div>
      )}
    </div>
  )
}

const ScanTab = () => {
  const [action, setAction] = useState('checkIn')
  const [result, setResult] = useState(null)
  const [checking, setChecking] = useState(false)
  const [otherQr, setOtherQr] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const videoRef = useRef(null)
  const scannerRef = useRef(null)
  const actionRef = useRef(action)
  const busyRef = useRef(false)
  const seenRef = useRef(new Map()) // code -> last time it was in view

  actionRef.current = action

  const handleCode = useCallback(async (code) => {
    if (!code.startsWith(CODE_PREFIX)) {
      setOtherQr(true)
      return
    }
    const now = Date.now()
    if (now - (seenRef.current.get(code) || 0) < SAME_BADGE_GAP_MS) {
      seenRef.current.set(code, now)
      return
    }
    if (busyRef.current) return
    seenRef.current.set(code, now)
    busyRef.current = true
    setOtherQr(false)
    setChecking(true)
    try {
      const res = await api.post('/ihthisabi/rukn-meet/scan', { code, action: actionRef.current }, { timeout: 15000 })
      setResult(res.data.data)
    } catch {
      setResult({ outcome: 'failed' })
    } finally {
      busyRef.current = false
      setChecking(false)
    }
  }, [])

  const startCamera = useCallback(async () => {
    setCameraError('')
    try {
      await scannerRef.current?.start()
    } catch (error) {
      setCameraError(cameraMessage(error))
    }
  }, [])

  useEffect(() => {
    const scanner = new QrScanner(videoRef.current, ({ data }) => handleCode(data), {
      preferredCamera: 'environment',
      maxScansPerSecond: 8,
      highlightScanRegion: true,
      highlightCodeOutline: true,
      returnDetailedScanResult: true,
      onDecodeError: () => {}, // called for every frame without a QR
    })
    scannerRef.current = scanner
    startCamera()
    return () => {
      scannerRef.current = null
      scanner.destroy()
    }
  }, [handleCode, startCamera])

  const changeAction = (key) => {
    setAction(key)
    setResult(null)
  }

  const ready = ACTIONS.find(({ key }) => key === action)

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-4">
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Scan mode">
          {ACTIONS.map(({ key, label, icon, active }) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={action === key}
              onClick={() => changeAction(key)}
              className={`flex min-h-[52px] items-center justify-center gap-2 rounded-xl text-base font-semibold transition-colors ${
                action === key ? active : 'bg-black/[0.045] text-gray-600'
              }`}
            >
              {React.createElement(icon, { className: 'h-5 w-5' })}
              {label}
            </button>
          ))}
        </div>

        <div className="relative aspect-square max-h-[36vh] w-full overflow-hidden rounded-2xl bg-[#02075D] lg:max-h-[62vh]">
          <video ref={videoRef} muted playsInline className="h-full w-full object-cover" />
          {cameraError && (
            <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-gray-900 p-6 text-center text-sm text-white">
              {cameraError}
              <button type="button" onClick={startCamera} className="btn-primary">Try again</button>
            </div>
          )}
        </div>

        <p className={`text-center text-xs ${otherQr ? 'font-semibold text-amber-700' : 'text-gray-500'}`}>
          {otherQr
            ? 'That is not the registration QR. Point at the one marked FOR REGISTRATION.'
            : 'Point the camera at the QR marked FOR REGISTRATION.'}
        </p>
      </div>

      <div aria-live="assertive" className={checking ? 'opacity-50' : ''}>
        {result ? <ScanResult result={result} /> : (
          <div className="flex h-full flex-col items-center justify-center rounded-2xl bg-[#E8ECF5] px-4 py-8 text-center">
            <span className={`mb-4 hidden h-16 w-16 items-center justify-center rounded-full lg:flex ${ready.active}`}>
              {React.createElement(ready.icon, { className: 'h-7 w-7' })}
            </span>
            <p className="text-base font-semibold text-gray-900 lg:text-2xl">
              Ready to {action === 'checkIn' ? 'check in' : 'check out'}
            </p>
            <p className="mt-1 hidden max-w-xs text-sm text-gray-600 lg:block">
              The member’s photo and details appear here after each scan.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

export default ScanTab
