import React, { useState } from 'react'
import toast from 'react-hot-toast'
import { api } from '../../../utils/ihthisabi/api'
import { ATTENDANCE } from '../../../utils/ihthisabi/ruknMeetAttendance'

// Present / Absent / Leave for one member; tapping the marked one clears it.
// A member who has checked in is present and cannot be changed.
// `row` is a row of GET /ihthisabi/rukn-meet/attendance.
const AttendanceMarker = ({ row, onMarked }) => {
  const [saving, setSaving] = useState(false)

  if (row.checkInAt) {
    return <span className="ih-chip ih-chip-dot bg-green-50 text-green-700">Present</span>
  }

  const mark = async (key) => {
    const attendance = row.attendance === key ? null : key
    setSaving(true)
    try {
      await api.put('/ihthisabi/rukn-meet/attendance', { attendance, ruknId: row.ruknId })
      onMarked(row, attendance)
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not mark attendance. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div role="group" aria-label={`Attendance of ${row.name}`}
      className={`grid w-full grid-cols-3 gap-0.5 rounded-full bg-black/[0.045] p-0.5 sm:w-56 ${saving ? 'opacity-50' : ''}`}>
      {ATTENDANCE.map(({ key, label, active }) => (
        <button
          key={key}
          type="button"
          aria-pressed={row.attendance === key}
          disabled={saving}
          onClick={() => mark(key)}
          className={`min-h-[44px] rounded-full px-2 text-xs font-medium transition-colors sm:min-h-[30px] ${
            row.attendance === key ? active : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

export default AttendanceMarker
