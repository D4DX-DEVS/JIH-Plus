import React, { useState } from 'react'

// A member's profile photo filling its (rounded, overflow-hidden) container,
// or `fallback` (usually the initial) when there is no photo or it fails to load.
const RuknPhoto = ({ url, alt = '', fallback }) => {
  const [failedUrl, setFailedUrl] = useState(null)
  if (!url || failedUrl === url) return fallback ?? null
  return (
    <img
      src={url}
      alt={alt}
      loading="lazy"
      className="h-full w-full object-cover"
      onError={() => setFailedUrl(url)}
    />
  )
}

export default RuknPhoto
