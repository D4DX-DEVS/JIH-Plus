// What an admin can mark for the Rukn Meet. Absent and Leave members get no badge.
export const ATTENDANCE = [
  { key: 'present', label: 'Present', active: 'bg-green-600 text-white' },
  { key: 'absent', label: 'Absent', active: 'bg-red-600 text-white' },
  { key: 'leave', label: 'Leave', active: 'bg-amber-400 text-gray-900' },
]

export const isBlocked = (attendance) => attendance === 'absent' || attendance === 'leave'
