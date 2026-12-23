import React, { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { IdCard, ListChecks, ScanLine } from 'lucide-react'
import { api } from '../../utils/ihthisabi/api'
import bannerArt from '../../assets/ruknMeet/banner.webp'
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
      <div className="ih-page-shell max-w-[1680px] lg:!px-5 lg:!py-4">
        <header className="relative mb-3 overflow-hidden rounded-2xl bg-[#02075D] text-white lg:mb-4">
          {/* The badge's own artwork, faded into the band's blue. */}
          <img src={bannerArt} alt="" aria-hidden="true"
            className="absolute inset-y-0 right-0 h-full w-full object-cover object-[50%_80%] opacity-70 [mask-image:linear-gradient(to_right,transparent_10%,#000_75%)] sm:w-[620px] sm:opacity-100" />

          <div className="relative p-3 sm:p-4 lg:px-6 lg:py-5">
            {/* On a phone the scanner needs the height, so only the tabs stay. */}
            <div className={`mb-3 items-end justify-between gap-4 lg:mb-4 ${tab === 'scan' ? 'hidden lg:flex' : 'flex'}`}>
              <div className="min-w-0">
                <h1 className="hidden text-3xl font-bold leading-none tracking-tight lg:block">Rukn Meet</h1>
                <p className="text-base font-semibold leading-snug lg:mt-2 lg:text-[15px] lg:font-medium lg:text-white/90">
                  Members Conference
                </p>
                <p className="text-xs leading-snug text-white/75 sm:text-sm">9 and 10 January 2027, Perumpilav</p>
              </div>
              {left && (
                <p className="shrink-0 rounded-xl bg-[#02075D]/70 px-3 py-1.5 text-right backdrop-blur-sm">
                  <span className="block text-2xl font-bold leading-none tabular-nums text-[#F3D19C] lg:text-4xl">{left.big}</span>
                  <span className="mt-1 block text-[11px] leading-none text-white/85 sm:text-xs">{left.small}</span>
                </p>
              )}
            </div>

            <div className="flex gap-1.5 sm:inline-flex" role="tablist" aria-label="Rukn Meet">
              {TABS.map(({ key, label, icon }) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setParams({ tab: key }, { replace: true })}
                  className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:min-h-[38px] sm:flex-none sm:px-4 sm:text-sm ${
                    tab === key ? 'bg-white text-[#02075D]' : 'bg-[#262E8C]/85 text-white hover:bg-[#363FA6]'
                  }`}
                >
                  {React.createElement(icon, { className: 'h-4 w-4 shrink-0' })}
                  {label}
                </button>
              ))}
            </div>
          </div>
        </header>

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
