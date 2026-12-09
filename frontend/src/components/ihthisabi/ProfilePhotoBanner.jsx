import React from 'react'
import { useNavigate } from 'react-router-dom'
import { Camera, ChevronRight } from 'lucide-react'
import { useIhthisabiProfilePhoto } from '../../hooks/useIhthisabiProfilePhoto'

// Dashboard notice for RUKN ID holders who have not uploaded the mandatory
// profile photo yet. Renders nothing once a photo exists, while the status is
// loading, and for accounts without a RUKN ID.
const ProfilePhotoBanner = ({ className = '' }) => {
  const { missing } = useIhthisabiProfilePhoto()
  const navigate = useNavigate()

  if (!missing) return null

  return (
    <section
      aria-labelledby="profile-photo-banner-title"
      className={`rounded-2xl border border-amber-300 bg-amber-50 p-3 sm:p-4 ${className}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
            <Camera className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 id="profile-photo-banner-title" className="text-sm font-semibold text-gray-900 sm:text-base">
                Upload your profile photo
              </h2>
              <span className="inline-flex items-center rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">
                Required
              </span>
            </div>
            <p className="mt-0.5 text-xs leading-snug text-gray-700 sm:text-sm">
              A profile photo is mandatory for every RUKN. Please upload a clear photo of your face now.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate('/ihthisabi/profile')}
          className="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#161F2F] px-5 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#1a2538] sm:w-auto"
        >
          Upload photo now
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </section>
  )
}

export default ProfilePhotoBanner
