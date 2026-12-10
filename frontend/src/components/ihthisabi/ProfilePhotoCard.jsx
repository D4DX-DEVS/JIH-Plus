import React, { useEffect, useRef, useState } from 'react'
import { AlertCircle, Camera, CheckCircle2, Loader2, User } from 'lucide-react'
import toast from 'react-hot-toast'
import { api } from '../../utils/ihthisabi/api'
import { useIhthisabiProfilePhoto } from '../../hooks/useIhthisabiProfilePhoto'
import ProfilePhotoEditor from './ProfilePhotoEditor'

// Any phone photo up to this size can be picked; the editor crops it to a
// square in the browser and the server replaces the background with white and
// compresses it under 300 KB.
const MAX_SOURCE_BYTES = 30 * 1024 * 1024
const MIN_SIDE = 100

// Load a picked file. The object URL stays alive while the editor shows it.
const readImage = (file) => new Promise((resolve, reject) => {
  const src = URL.createObjectURL(file)
  const img = new Image()
  img.onload = () => resolve({ img, src, width: img.naturalWidth, height: img.naturalHeight })
  img.onerror = () => {
    URL.revokeObjectURL(src)
    reject(new Error('This image could not be opened. Please choose a JPG or PNG photo.'))
  }
  img.src = src
})

const PHOTO_SPECS = ['1:1 square photo', 'Background turned white', 'JPG, PNG or WebP', 'Saved under 300 KB']

const formatDate = (value) => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

const primaryBtn = 'inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-[#161F2F] px-5 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#1a2538] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto'
const secondaryBtn = 'inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-gray-300 bg-transparent px-5 py-2 text-sm font-semibold text-gray-800 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto'

// Mandatory profile photo for every RUKN ID holder, shown on the profile page.
const ProfilePhotoCard = ({ name }) => {
  const { status, required, photo, missing, setPhoto } = useIhthisabiProfilePhoto()
  const inputRef = useRef(null)
  const [editing, setEditing] = useState(null) // { img, src, width, height } open in the editor
  const [preparing, setPreparing] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [imageFailed, setImageFailed] = useState(false)

  useEffect(() => () => { if (editing?.src) URL.revokeObjectURL(editing.src) }, [editing])
  useEffect(() => { setImageFailed(false) }, [photo?.url])

  // The main admin has no RUKN ID and is never asked for a photo.
  if (status === 'ready' && !required) return null

  const initials = (name || '')
    .split(' ')
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()

  const busy = preparing || uploading
  const src = (!imageFailed && photo?.url) || null
  const attention = missing

  const choose = () => {
    if (busy) return
    setError('')
    inputRef.current?.click()
  }

  const handleFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = '' // let the same file be picked again
    if (!file) return
    if (file.type && !file.type.startsWith('image/')) {
      setError('Please choose an image file (JPG or PNG).')
      return
    }
    if (file.size > MAX_SOURCE_BYTES) {
      setError('This photo is too large. Please choose an image under 30 MB.')
      return
    }
    setPreparing(true)
    setError('')
    try {
      const image = await readImage(file)
      if (Math.min(image.width, image.height) < MIN_SIDE) {
        URL.revokeObjectURL(image.src)
        throw new Error('This photo is too small. Please choose a clearer photo.')
      }
      setEditing(image)
    } catch (err) {
      setError(err.message || 'This image could not be used. Please try another photo.')
    } finally {
      setPreparing(false)
    }
  }

  const closeEditor = () => {
    if (uploading) return
    setEditing(null)
    setError('')
  }

  // Called by the editor with the cropped square JPEG.
  const save = async (blob) => {
    if (uploading) return
    setUploading(true)
    setProgress(0)
    setError('')
    try {
      const form = new FormData()
      form.append('photo', blob, 'profile-photo.jpg')
      const response = await api.post('/ihthisabi/profile-photo', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (evt) => {
          if (evt.total) setProgress(Math.round((evt.loaded / evt.total) * 100))
        }
      })
      const saved = response.data?.data?.photo
      if (!saved?.url) throw new Error('Photo upload failed. Please try again.')
      setPhoto(saved)
      setEditing(null)
      toast.success('Profile photo saved')
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Photo upload failed. Please check your connection and try again.')
    } finally {
      setUploading(false)
    }
  }

  let message
  if (status === 'loading' || status === 'idle') message = 'Checking your profile photo…'
  else if (photo) message = `Updated ${formatDate(photo.updatedAt)}. You can change it any time.`
  else if (status === 'error') message = 'Could not check your profile photo. You can still upload one now.'
  else message = 'Mandatory for every RUKN. Upload a clear, recent photo of your face, looking at the camera.'

  return (
    <section
      id="profile-photo"
      aria-labelledby="profile-photo-title"
      className={`mb-3 rounded-lg border p-3 sm:mb-4 sm:rounded-xl sm:p-5 ${
        attention ? 'border-amber-300 bg-amber-50' : 'border-gray-100 bg-white shadow-sm'
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleFile}
      />

      <div className="flex flex-col items-center gap-3 text-center sm:flex-row sm:items-center sm:gap-5 sm:text-left">
        <button
          type="button"
          onClick={choose}
          disabled={busy}
          className="relative shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed"
          aria-label={photo ? 'Choose a different profile photo' : 'Choose a profile photo'}
        >
          <span
            className={`flex h-[104px] w-[104px] items-center justify-center overflow-hidden rounded-full ring-4 ${
              src ? 'bg-gray-200' : 'bg-primary/10'
            } ${attention ? 'ring-amber-200' : 'ring-primary/15'}`}
          >
            {src ? (
              <img
                src={src}
                alt="Your profile photo"
                className="h-full w-full object-cover"
                onError={() => setImageFailed(true)}
              />
            ) : initials ? (
              <span className="text-[32px] font-semibold text-primary">{initials}</span>
            ) : (
              <User className="h-10 w-10 text-primary" />
            )}
            {busy && (
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40">
                <Loader2 className="h-7 w-7 animate-spin text-white" />
              </span>
            )}
          </span>
          <span className="absolute bottom-0.5 right-0.5 flex h-9 w-9 items-center justify-center rounded-full bg-[#161F2F] text-white ring-2 ring-white">
            <Camera className="h-4 w-4" />
          </span>
        </button>

        <div className="w-full min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
            <h2 id="profile-photo-title" className="text-sm font-semibold text-gray-900 sm:text-lg">
              Profile Photo <span className="text-red-600" aria-hidden="true">*</span>
              <span className="sr-only">(required)</span>
            </h2>
            {photo ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-semibold text-green-700 ring-1 ring-green-200">
                <CheckCircle2 className="h-3 w-3" /> Uploaded
              </span>
            ) : status === 'ready' ? (
              <span className="inline-flex items-center rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">
                Required
              </span>
            ) : null}
          </div>

          <p className="mt-1 text-xs text-gray-600 sm:text-sm">{message}</p>

          <ul className="mt-2 flex flex-wrap justify-center gap-1.5 sm:justify-start" aria-label="Photo requirements">
            {PHOTO_SPECS.map((spec) => (
              <li key={spec} className="inline-flex items-center rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-medium text-gray-700 ring-1 ring-gray-200">
                {spec}
              </li>
            ))}
          </ul>

          {error && !editing && (
            <p role="alert" className="mt-2 flex items-start justify-center gap-1.5 text-xs font-medium text-red-700 sm:justify-start sm:text-sm">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </p>
          )}

          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={choose}
              disabled={busy || status === 'loading' || status === 'idle'}
              className={photo ? secondaryBtn : primaryBtn}
            >
              {preparing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
              {preparing ? 'Opening photo…' : photo ? 'Change photo' : 'Upload photo'}
            </button>
          </div>
        </div>
      </div>

      {editing && (
        <ProfilePhotoEditor
          image={editing}
          saving={uploading}
          progress={progress}
          error={error}
          onCancel={closeEditor}
          onSave={save}
        />
      )}
    </section>
  )
}

export default ProfilePhotoCard
