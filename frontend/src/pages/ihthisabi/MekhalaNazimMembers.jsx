import ResponsiveTable from '../../components/tables/ResponsiveTable.jsx'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { api } from '../../utils/ihthisabi/api'
import Pagination from '../../components/ihthisabi/Pagination'
import PhotoFilter from '../../components/ihthisabi/PhotoFilter'
import RuknPhoto from '../../components/ihthisabi/RuknPhoto'
import { MemberCategoryBadge } from '../../components/ihthisabi/MemberCategoryControl'

// Mekhala Nazim: the members of the districts in their mekhala, with search,
// district and profile photo filters. Read-only.
const MekhalaNazimMembers = () => {
  const [members, setMembers] = useState([])
  const [pagination, setPagination] = useState({ current: 1, pages: 1, total: 0 })
  const [photoCounts, setPhotoCounts] = useState(null)
  const [mekhala, setMekhala] = useState('')
  const [districts, setDistricts] = useState([])
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [district, setDistrict] = useState('')
  const [photo, setPhoto] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const latestRequest = useRef(0)

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300)
    return () => clearTimeout(timer)
  }, [search])

  const fetchMembers = useCallback(async (page = 1) => {
    const request = ++latestRequest.current
    setLoading(true)
    setError('')
    try {
      const response = await api.get('/mekhalanazim/members', {
        params: {
          page,
          limit: 20,
          search: debouncedSearch || undefined,
          district: district || undefined,
          photo: photo || undefined
        }
      })
      if (request !== latestRequest.current) return // a newer filter is loading
      const data = response.data?.data || {}
      setMembers(data.members || [])
      setPagination(data.pagination || { current: 1, pages: 1, total: 0 })
      setPhotoCounts(data.photoCounts || null)
      setMekhala(data.mekhala || '')
      setDistricts(data.districts || [])
    } catch (err) {
      if (request !== latestRequest.current) return
      setError(err.response?.data?.message || 'Could not load members. Please try again.')
    } finally {
      if (request === latestRequest.current) setLoading(false)
    }
  }, [debouncedSearch, district, photo])

  useEffect(() => {
    fetchMembers(1)
  }, [fetchMembers])

  const initialOf = (member) => (member.name || 'U').charAt(0).toUpperCase()

  return (
    <div className="ih-screen bg-gray-50">
      <div className="ih-page-shell max-w-5xl">
        <div className="mb-2 hidden min-w-0 lg:mb-3 lg:block">
          <h1 className="ih-page-title">Members</h1>
          <p className="ih-page-subtitle">
            {mekhala ? `${mekhala} mekhala — ` : ''}members of your districts
          </p>
        </div>

        {/* Filters — placeholders carry the labels. */}
        <div className="ih-surface mb-3 space-y-2 p-2 sm:p-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <Search className="ih-filter-icon" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, RUKN ID, unit, area..."
                className="ih-field h-[44px] pr-3 text-base sm:h-9 sm:text-sm"
              />
            </div>
            <select
              value={district}
              onChange={(e) => setDistrict(e.target.value)}
              aria-label="District"
              className="ih-filter-select pl-3 sm:w-56"
            >
              <option value="">All Districts</option>
              {districts.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </div>
          <PhotoFilter value={photo} onChange={setPhoto} counts={photoCounts} className="sm:w-fit" />
        </div>

        <div className="ih-surface overflow-hidden">
          {error ? (
            <div className="px-4 py-8 text-center text-sm text-red-600">
              {error}
              <button onClick={() => fetchMembers(pagination.current)} className="ml-2 font-medium underline">
                Retry
              </button>
            </div>
          ) : loading && members.length === 0 ? (
            <p className="py-8 text-center text-sm text-gray-400">Loading members…</p>
          ) : members.length === 0 ? (
            <p className="py-8 text-center text-sm text-gray-400">No members found</p>
          ) : (
            <div className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
              {/* Mobile: one row per member */}
              <div className="ih-list lg:hidden">
                {members.map((member) => (
                  <div key={member._id} className="ih-list-row">
                    <div className="ih-avatar overflow-hidden bg-primary/10 text-primary">
                      <RuknPhoto url={member.photoUrl} fallback={initialOf(member)} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="ih-list-title min-w-0 max-w-full">{member.name}</div>
                        <MemberCategoryBadge category={member.memberCategory} />
                      </div>
                      <div className="ih-list-meta">
                        {member.ruknId}{member.gender ? ` · ${member.gender}` : ''}
                      </div>
                      <div className="ih-list-meta">
                        {/* Members without a unit carry '-' as their unit. */}
                        {[member.district, member.unit].filter((v) => v && v !== '-').join(' · ') || '—'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop: table */}
              <div className="hidden lg:block lg:overflow-x-auto">
                <ResponsiveTable className="ih-table-compact w-full min-w-full divide-y divide-gray-200 text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      {['RUKN ID', 'Name', 'Gender', 'District', 'Area', 'Unit'].map((label) => (
                        <th key={label} className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {members.map((member) => (
                      <tr key={member._id} className="hover:bg-gray-50">
                        <td className="whitespace-nowrap px-4 py-3 font-medium text-gray-900">{member.ruknId}</td>
                        <td className="px-4 py-3 text-gray-900">
                          <span className="inline-flex items-center gap-2">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
                              <RuknPhoto url={member.photoUrl} fallback={initialOf(member)} />
                            </span>
                            {member.name}
                            <MemberCategoryBadge category={member.memberCategory} />
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-gray-600">{member.gender || '-'}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-gray-600">{member.district || '-'}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-gray-600">{member.area || '-'}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-gray-600">{member.unit || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </ResponsiveTable>
              </div>
            </div>
          )}
          <Pagination pagination={pagination} onPageChange={fetchMembers} loading={loading} itemLabel="members" />
        </div>
      </div>
    </div>
  )
}

export default MekhalaNazimMembers
