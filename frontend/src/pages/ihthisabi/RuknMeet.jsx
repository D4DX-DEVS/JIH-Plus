import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { IdCard, ListChecks, ScanLine } from 'lucide-react'
import { api } from '../../utils/ihthisabi/api'
import PageHeader from '../../components/ihthisabi/PageHeader'
import BadgesTab from '../../components/ihthisabi/ruknMeet/BadgesTab'
import ScanTab from '../../components/ihthisabi/ruknMeet/ScanTab'
import AttendanceTab from '../../components/ihthisabi/ruknMeet/AttendanceTab'

const TABS = [
  { key: 'badges', label: 'Badges', icon: IdCard },
  { key: 'scan', label: 'Scan QR', icon: ScanLine },
  { key: 'attendance', label: 'Attendance', icon: ListChecks },
]

const FIRST_DAY = new Date('2027-01-09T00:00:00+05:30')
const LAST_DAY = 2

// Days until the conference, or which day of it today is; null once it is over.
const countdown = () => {
  const days = Math.ceil((FIRST_DAY - Date.now()) / 86400000)
  if (days > 1) return { big: days, small: 'days to go' }
  if (days === 1) return { big: 1, small: 'day to go' }
  const day = 1 - days
  return day <= LAST_DAY ? { big: `Day ${day}`, small: 'of the conference' } : null
}

// Admin: entry pass badges for the Rukn Meet, QR check-in / check-out at the
// gate, and attendance (marking Present / Absent / Leave, list and export). The
// tab is in the URL so a phone used at the gate reopens on the scanner.
const RuknMeet = () => {
  const [params, setParams] = useSearchParams()
  const tab = TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'badges'
  const [options, setOptions] = useState(null)
  const [error, setError] = useState('')
  const left = countdown()

  const loadOptions = useCallback(async () => {
    setError('')
    try {
      const res = await api.get('/ihthisabi/rukn-meet/options')
      setOptions(res.data.data)
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load the member list. Please try again.')
    }
  }, [])

  // Reloaded each time Badges opens: attendance marked meanwhile changes who
  // gets a badge.
  const onBadges = tab === 'badges'
  useEffect(() => { loadOptions() }, [loadOptions, onBadges])

  return (
    <div className="ih-screen bg-gray-50">
      <div className="ih-page-shell">
        {/* On a phone the scanner needs the height, so only the tabs stay. */}
        <PageHeader
          title="Rukn Meet"
          onPhone={tab === 'scan' ? 'tabs' : 'all'}
          subtitle={
            <>
              <p className="text-base font-semibold leading-snug text-white lg:text-[15px] lg:font-medium lg:text-white/90">
                Members Conference
              </p>
              <p>9 and 10 January 2027, Perumpilav</p>
            </>
          }
          aside={left && (
            <p className="rounded-xl bg-[#02075D]/70 px-3 py-1.5 text-right backdrop-blur-sm">
              <span className="block text-2xl font-bold leading-none tabular-nums text-[#F3D19C] lg:text-4xl">{left.big}</span>
              <span className="mt-1 block text-[11px] leading-none text-white/85 sm:text-xs">{left.small}</span>
            </p>
          )}
          tabs={TABS.map((t) => ({
            ...t,
            active: tab === t.key,
            onSelect: () => setParams({ tab: t.key }, { replace: true }),
          }))}
        />

        {error && tab !== 'scan' && (
          <div role="alert" className="ih-surface mb-3 px-4 py-3 text-sm text-red-600">
            {error}
            <button type="button" onClick={loadOptions} className="ml-2 font-medium underline">Retry</button>
          </div>
        )}

        {/* Kept mounted so a file being prepared carries on while another tab is open. */}
        <div className={onBadges ? '' : 'hidden'}>
          <BadgesTab
            options={options}
            onMarked={loadOptions}
            onOpenAttendance={(place) => setParams({ tab: 'attendance', ...place }, { replace: true })}
          />
        </div>
        {tab === 'scan' && <ScanTab />}
        {tab === 'attendance' && <AttendanceTab options={options} />}
      </div>
    </div>
  )
}

export default RuknMeet
