import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileText, ChevronRight, User, Users } from 'lucide-react'
import toast from 'react-hot-toast'
import { api } from '../../utils/ihthisabi/api'
import { useAuth } from '../../contexts/ihthisabi/AuthContext'
import { REPORT_SCOPES } from '../../utils/ihthisabi/reportScopes'

const ROLE_META = {
  rukn: { label: 'Members', icon: User },
  unitAdmin: { label: 'Unit admins', icon: Users }
}

// `unit` is '-' for members without a unit
const placeName = (value) => (value && value !== '-' ? value : '')

const COPY = {
  districtAdmin: {
    title: 'District Reports',
    subtitle: (user) => `Submissions from members and unit admins${placeName(user?.district) ? ` in ${user.district}` : ''}`,
    empty: 'Reports the admin assigns to members or unit admins appear here.'
  },
  unitAdmin: {
    title: 'Member Reports',
    subtitle: (user) => `Reports ${placeName(user?.unit) ? `${user.unit}'s` : 'your unit\'s'} members submit`,
    empty: 'Reports the admin assigns to members appear here.'
  }
}

const reportDate = (r) => {
  if (r.month && r.year) return new Date(r.year, r.month - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
  const d = r.scheduledFor || r.createdAt
  return d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : ''
}

const UnitStatus = ({ summary }) => {
  if (!summary?.expected) return null
  return summary.pending > 0
    ? <span className="text-[11px] font-medium text-amber-600">{summary.pending} unit{summary.pending === 1 ? '' : 's'} pending</span>
    : <span className="text-[11px] font-medium text-green-600">All units in</span>
}

// Reports whose submissions a district admin (members + unit admins of the
// district) or a unit admin (the unit's members) can look through. Opening one
// leads to the same submissions page the admin has, limited to that scope.
const ScopedReports = ({ scope }) => {
  const cfg = REPORT_SCOPES[scope]
  const copy = COPY[scope]
  const navigate = useNavigate()
  const { user } = useAuth()
  const [reports, setReports] = useState(null)

  useEffect(() => {
    let cancelled = false
    api.get(cfg.reportsApi)
      .then((res) => { if (!cancelled) setReports(res.data.data?.reports || []) })
      .catch((err) => {
        if (cancelled) return
        setReports([])
        toast.error(err.response?.data?.message || 'Failed to load reports')
      })
    return () => { cancelled = true }
  }, [cfg.reportsApi])

  const open = (id) => navigate(cfg.report(id))

  return (
    <div className="ih-screen bg-gray-50">
      <div className="ih-page-shell max-w-3xl">
        <div className="mb-2 hidden min-w-0 lg:mb-3 lg:block">
          <h1 className="ih-page-title">{copy.title}</h1>
          <p className="ih-page-subtitle">{copy.subtitle(user)}</p>
        </div>

        {reports === null ? (
          <div className="flex items-center justify-center py-16">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
          </div>
        ) : reports.length === 0 ? (
          <div className="ih-surface px-4 py-8 text-center sm:py-12">
            <FileText className="w-9 h-9 text-gray-300 mx-auto mb-2" />
            <h3 className="text-sm font-medium text-gray-900 mb-1">No reports yet</h3>
            <p className="text-xs text-gray-500">{copy.empty}</p>
          </div>
        ) : (
          <div className="ih-section-card ih-list overflow-hidden">
            {reports.map((r) => (
              <div key={r._id} onClick={() => open(r._id)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(r._id) } }}
                role="button" tabIndex={0} className="ih-list-row ih-list-row-roomy cursor-pointer">
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  r.submitted > 0 ? 'bg-[#161F2F] text-white' : 'bg-gray-100 text-gray-400'
                }`}>
                  <FileText className="w-4 h-4" />
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="ih-list-title min-w-0 max-w-full [overflow-wrap:anywhere]">{r.title}</h3>
                    {r.isActive === false && <span className="ih-chip bg-gray-100 text-gray-500">Inactive</span>}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                    {reportDate(r) && <span className="ih-list-meta">{reportDate(r)}</span>}
                    {scope === 'districtAdmin' && r.targetRoles.map((role) => {
                      const meta = ROLE_META[role]
                      if (!meta) return null
                      const Icon = meta.icon
                      return (
                        <span key={role} className="ih-chip bg-gray-100 text-gray-600">
                          <Icon className="w-3 h-3" /> {meta.label}
                        </span>
                      )
                    })}
                  </div>
                </div>

                <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                  <span className="text-base font-bold leading-none text-gray-900">{r.submitted}</span>
                  <span className="text-[11px] text-gray-500">submitted</span>
                  <UnitStatus summary={r.unitSummary} />
                </div>
                <ChevronRight className="w-4 h-4 shrink-0 text-gray-300" />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export default ScopedReports
