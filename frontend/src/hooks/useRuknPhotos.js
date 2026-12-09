import { useEffect, useMemo, useState } from 'react'
import { api } from '../utils/ihthisabi/api'

// Admin lists: profile photos for the RUKN IDs on screen. Results (including
// "no photo") are cached for the session, so paging back and forth or opening
// a profile from the list does not refetch.
const cache = new Map() // ruknId -> { url, updatedAt } | null

export const useRuknPhotos = (ruknIds) => {
  const key = useMemo(
    () => [...new Set((ruknIds || []).map((id) => String(id || '').trim()).filter(Boolean))].join(','),
    [ruknIds]
  )
  const [, setVersion] = useState(0)

  useEffect(() => {
    const missing = key ? key.split(',').filter((id) => !cache.has(id)) : []
    if (!missing.length) return
    let cancelled = false
    api.get('/ihthisabi/profile-photo/lookup', { params: { ruknIds: missing.join(',') } })
      .then((res) => {
        const photos = res.data?.data?.photos || {}
        missing.forEach((id) => cache.set(id, photos[id] || null))
        if (!cancelled) setVersion((v) => v + 1)
      })
      .catch(() => { /* photos are decoration here; initials stay */ })
    return () => { cancelled = true }
  }, [key])

  return (ruknId) => cache.get(String(ruknId || '').trim()) || null
}
