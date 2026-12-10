import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Crosshair, Loader2, Maximize, Minimize, Minus, Plus, Upload, X } from 'lucide-react'

// Profile photos are square (1:1). The editor exports at most 800 x 800; the
// server replaces the background with white and compresses whatever arrives
// to a JPEG under 300 KB.
const OUTPUT_SIDE = 800
const MIN_OUTPUT_SIDE = 200
const MAX_ZOOM = 4

// The view is kept in "frame units" (1 = the frame's side), so it does not
// depend on how big the frame is on screen:
//   z    zoom, where 1 = Fill (the photo's short side equals the frame side)
//   x, y offset of the photo's centre from the frame's centre
const clampZoom = (z, base) => Math.min(MAX_ZOOM, Math.max(base.minZoom, z))

const clampView = ({ z, x, y }, base) => {
  const zoom = clampZoom(z, base)
  // A photo larger than the frame may not leave a gap at an edge; a photo
  // smaller than the frame (Fit) may not slide out of it.
  const limitX = Math.abs(zoom * base.w - 1) / 2
  const limitY = Math.abs(zoom * base.h - 1) / 2
  return {
    z: zoom,
    x: Math.min(limitX, Math.max(-limitX, x)),
    y: Math.min(limitY, Math.max(-limitY, y))
  }
}

// Zoom so the photo point under (px, py) stays under it.
const zoomAbout = (view, z, px, py, base) => {
  const zoom = clampZoom(z, base)
  const ratio = zoom / view.z
  return { z: zoom, x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio }
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'

const ProfilePhotoEditor = ({ image, saving, progress, error, onCancel, onSave }) => {
  const { img, src, width, height } = image
  const base = useMemo(() => {
    const short = Math.min(width, height)
    return { w: width / short, h: height / short, minZoom: short / Math.max(width, height), short }
  }, [width, height])

  const [view, setView] = useState({ z: 1, x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const [renderError, setRenderError] = useState('')
  const dialogRef = useRef(null)
  const frameRef = useRef(null)
  const pointers = useRef(new Map())
  const pinch = useRef(null)
  const savingRef = useRef(saving)
  const onCancelRef = useRef(onCancel)
  const titleId = useId()
  const hintId = useId()

  savingRef.current = saving
  onCancelRef.current = onCancel

  const update = useCallback((change) => setView((v) => clampView(change(v), base)), [base])

  // Frame-unit position of a screen point, measured from the frame's centre.
  const framePoint = (clientX, clientY) => {
    const rect = frameRef.current.getBoundingClientRect()
    return { px: (clientX - rect.left) / rect.width - 0.5, py: (clientY - rect.top) / rect.height - 0.5 }
  }

  // Modal behaviour: lock page scroll, Escape closes, Tab stays inside.
  useEffect(() => {
    const previousFocus = document.activeElement
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const frame = window.requestAnimationFrame(() => dialogRef.current?.focus())

    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !savingRef.current) onCancelRef.current()
      if (e.key !== 'Tab' || !dialogRef.current) return
      const focusable = Array.from(dialogRef.current.querySelectorAll(FOCUSABLE))
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus()
    }
  }, [])

  // Mouse wheel / trackpad zoom. React's wheel listener is passive, so it
  // could not stop the page from scrolling; attach one that can.
  useEffect(() => {
    const el = frameRef.current
    const onWheel = (e) => {
      e.preventDefault()
      if (savingRef.current) return
      const delta = Math.max(-100, Math.min(100, e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY))
      const { px, py } = framePoint(e.clientX, e.clientY)
      update((v) => zoomAbout(v, v.z * Math.exp(-delta * 0.002), px, py, base))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [update, base])

  const onPointerDown = (e) => {
    if (saving || (e.pointerType === 'mouse' && e.button !== 0)) return
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* drag still works without capture */ }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    pinch.current = null
    setDragging(true)
  }

  const onPointerMove = (e) => {
    const map = pointers.current
    const prev = map.get(e.pointerId)
    if (!prev) return
    map.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (map.size === 1) {
      const side = frameRef.current.getBoundingClientRect().width
      const dx = (e.clientX - prev.x) / side
      const dy = (e.clientY - prev.y) / side
      update((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
      return
    }

    // Two fingers: zoom by the change in their distance, and move with their midpoint.
    const [a, b] = [...map.values()]
    const dist = Math.hypot(a.x - b.x, a.y - b.y)
    const { px, py } = framePoint((a.x + b.x) / 2, (a.y + b.y) / 2)
    const last = pinch.current
    pinch.current = { dist, px, py }
    if (!last || !last.dist) return
    update((v) => {
      const z = clampZoom(v.z * (dist / last.dist), base)
      const ratio = z / v.z
      return { z, x: px - (last.px - v.x) * ratio, y: py - (last.py - v.y) * ratio }
    })
  }

  const onPointerEnd = (e) => {
    pointers.current.delete(e.pointerId)
    pinch.current = null
    if (!pointers.current.size) setDragging(false)
  }

  const zoomBy = (factor) => update((v) => zoomAbout(v, v.z * factor, 0, 0, base))

  const onFrameKeyDown = (e) => {
    if (saving) return
    const step = e.shiftKey ? 0.1 : 0.02
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    if (moves[e.key]) {
      e.preventDefault()
      const [dx, dy] = moves[e.key]
      update((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault()
      zoomBy(1.1)
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault()
      zoomBy(1 / 1.1)
    }
  }

  const photoW = view.z * base.w
  const photoH = view.z * base.h
  const left = 0.5 + view.x - photoW / 2
  const top = 0.5 + view.y - photoH / 2

  const centred = Math.abs(view.x) < 0.001 && Math.abs(view.y) < 0.001
  const isFill = centred && Math.abs(view.z - 1) < 0.005
  const canFit = base.minZoom < 0.995 // a square photo already fits
  const isFit = canFit && centred && Math.abs(view.z - base.minZoom) < 0.005

  // Draw exactly what the frame shows; white where the photo does not reach.
  const renderBlob = () => new Promise((resolve, reject) => {
    const side = Math.round(Math.min(OUTPUT_SIDE, Math.max(MIN_OUTPUT_SIDE, base.short / view.z)))
    const canvas = document.createElement('canvas')
    canvas.width = side
    canvas.height = side
    const ctx = canvas.getContext('2d')
    if (!ctx) { reject(new Error('no canvas')); return }
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, side, side)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, left * side, top * side, photoW * side, photoH * side)
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no blob'))), 'image/jpeg', 0.92)
  })

  const handleSave = async () => {
    if (saving) return
    setRenderError('')
    let blob
    try {
      blob = await renderBlob()
    } catch {
      setRenderError('This photo could not be prepared. Please try another photo.')
      return
    }
    onSave(blob)
  }

  const shownError = renderError || error
  const fitBtn = (active) => `inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
    active ? 'border-[#161F2F] bg-[#161F2F] text-white' : 'border-gray-300 text-gray-800 hover:bg-gray-50'
  }`
  const iconBtn = 'inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full border border-gray-300 text-gray-800 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40'

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-black/50" onClick={saving ? undefined : onCancel} aria-hidden="true" />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative flex max-h-[100dvh] w-full flex-col overflow-y-auto overscroll-contain rounded-t-2xl bg-[#ffffff] shadow-xl outline-none sm:max-h-[calc(100dvh-2rem)] sm:max-w-md sm:rounded-2xl"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="flex items-start justify-between gap-3 px-4 pb-2 pt-3 sm:px-5 sm:pt-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-gray-900">Adjust your photo</h2>
            <p className="mt-0.5 text-xs text-gray-600">Square photo · 1:1 ratio</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="-mr-2 inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full text-gray-500 hover:bg-gray-100 disabled:opacity-40"
            aria-label="Close without saving"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-4 sm:px-5">
          <div
            ref={frameRef}
            tabIndex={0}
            role="group"
            aria-roledescription="photo position"
            aria-label="Photo position. Drag to move it, pinch or scroll to zoom. With the keyboard, use the arrow keys to move and plus or minus to zoom."
            aria-describedby={hintId}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onKeyDown={onFrameKeyDown}
            className={`relative mx-auto aspect-square w-full min-w-[220px] max-w-[min(360px,calc(100dvh_-_330px))] touch-none select-none overflow-hidden rounded-xl bg-[#ffffff] outline-none ring-1 ring-gray-200 focus-visible:ring-2 focus-visible:ring-[#161F2F] ${
              dragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            <img
              src={src}
              alt=""
              draggable={false}
              className="pointer-events-none absolute max-w-none select-none"
              style={{
                left: `${left * 100}%`,
                top: `${top * 100}%`,
                width: `${photoW * 100}%`,
                height: `${photoH * 100}%`
              }}
            />
            {dragging && (
              <div className="pointer-events-none absolute inset-0" aria-hidden="true">
                <span className="absolute inset-y-0 left-1/3 w-px bg-white/70" />
                <span className="absolute inset-y-0 left-2/3 w-px bg-white/70" />
                <span className="absolute inset-x-0 top-1/3 h-px bg-white/70" />
                <span className="absolute inset-x-0 top-2/3 h-px bg-white/70" />
              </div>
            )}
            {/* The circle is how the photo appears around the app; corners are kept but dimmed. */}
            <div
              className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_9999px_rgba(15,23,42,0.45)] ring-2 ring-white/90"
              aria-hidden="true"
            />
          </div>

          <p id={hintId} className="mt-2 text-center text-xs text-gray-600">
            Keep your face inside the circle. Drag to move, pinch or slide to zoom.
            The background is replaced with white when you save.
          </p>

          <div className="mt-3 flex items-center gap-2">
            <button type="button" onClick={() => zoomBy(1 / 1.2)} disabled={saving || view.z <= base.minZoom + 0.001} className={iconBtn} aria-label="Zoom out">
              <Minus className="h-4 w-4" />
            </button>
            <input
              type="range"
              min={base.minZoom}
              max={MAX_ZOOM}
              step={0.01}
              value={view.z}
              disabled={saving}
              onChange={(e) => update((v) => zoomAbout(v, Number(e.target.value), 0, 0, base))}
              className="h-[44px] min-w-0 flex-1 cursor-pointer accent-[#161F2F]"
              aria-label="Zoom"
              aria-valuetext={`${Math.round(view.z * 100)}%`}
            />
            <button type="button" onClick={() => zoomBy(1.2)} disabled={saving || view.z >= MAX_ZOOM - 0.001} className={iconBtn} aria-label="Zoom in">
              <Plus className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-2 grid grid-cols-3 gap-2">
            <button type="button" onClick={() => update(() => ({ z: 1, x: 0, y: 0 }))} disabled={saving} className={fitBtn(isFill)} aria-pressed={isFill} title="Fill the frame with the photo">
              <Maximize className="h-3.5 w-3.5" /> Fill
            </button>
            <button type="button" onClick={() => update(() => ({ z: base.minZoom, x: 0, y: 0 }))} disabled={saving || !canFit} className={fitBtn(isFit)} aria-pressed={isFit} title="Show the whole photo inside the frame">
              <Minimize className="h-3.5 w-3.5" /> Fit
            </button>
            <button type="button" onClick={() => update((v) => ({ ...v, x: 0, y: 0 }))} disabled={saving || centred} className={fitBtn(false)} title="Move the photo back to the centre">
              <Crosshair className="h-3.5 w-3.5" /> Center
            </button>
          </div>

          {shownError && (
            <p role="alert" className="mt-3 flex items-start gap-1.5 text-xs font-medium text-red-700 sm:text-sm">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{shownError}</span>
            </p>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 border-t border-gray-100 px-4 py-3 sm:flex sm:justify-end sm:px-5">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-gray-300 px-5 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-[#161F2F] px-5 text-sm font-semibold text-white shadow-sm hover:bg-[#1a2538] disabled:cursor-not-allowed disabled:opacity-70"
          >
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {progress > 0 && progress < 100
                  ? `Uploading ${progress}%`
                  : progress === 100 ? 'Removing background…' : 'Saving…'}
              </>
            ) : (
              <>
                <Upload className="h-4 w-4" />
                Save photo
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

export default ProfilePhotoEditor
