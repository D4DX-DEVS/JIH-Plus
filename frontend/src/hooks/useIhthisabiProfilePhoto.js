import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { api } from '../utils/ihthisabi/api'
import { useAuth } from '../contexts/ihthisabi/AuthContext'

// Mandatory IHTHISABI profile photo. Every account with a RUKN ID (member,
// unit admin, district admin, mekhala nazim) must have one; the photo belongs
// to the person, so it is keyed by RUKN ID and shared across their roles.
// One module-level copy keeps the dashboard banner and the profile page in
// step: saving on the profile page clears the banner without a refetch.

let state = { key: null, status: 'idle', required: false, photo: null }
let inflightKey = null
const listeners = new Set()

const emit = (next) => {
  state = next
  listeners.forEach((listener) => listener())
}

const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const getSnapshot = () => state

const load = (key) => {
  if (inflightKey === key) return
  inflightKey = key
  emit({ key, status: 'loading', required: false, photo: null })
  api.get('/ihthisabi/profile-photo')
    .then((res) => {
      if (state.key !== key) return
      const data = res.data?.data || {}
      emit({ key, status: 'ready', required: Boolean(data.required), photo: data.photo || null })
    })
    .catch(() => {
      // Unknown state: say nothing rather than nag someone who may have a photo.
      if (state.key === key) emit({ key, status: 'error', required: false, photo: null })
    })
    .finally(() => {
      if (inflightKey === key) inflightKey = null
    })
}

export const useIhthisabiProfilePhoto = () => {
  const { user } = useAuth()
  const ruknId = user && user.role !== 'admin' && user.ruknId ? String(user.ruknId) : null
  const snapshot = useSyncExternalStore(subscribe, getSnapshot)

  useEffect(() => {
    if (ruknId && (state.key !== ruknId || state.status === 'error')) load(ruknId)
  }, [ruknId])

  const setPhoto = useCallback((photo) => {
    if (ruknId) emit({ key: ruknId, status: 'ready', required: true, photo })
  }, [ruknId])

  if (!ruknId) {
    return { status: 'ready', required: false, photo: null, missing: false, setPhoto }
  }

  const current = snapshot.key === ruknId
    ? snapshot
    : { status: 'loading', required: false, photo: null }

  return {
    status: current.status,
    required: current.required,
    photo: current.photo,
    missing: current.status === 'ready' && current.required && !current.photo,
    setPhoto
  }
}
