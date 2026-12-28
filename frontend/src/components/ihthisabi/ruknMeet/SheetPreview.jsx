import React, { useMemo } from 'react'
import { QrCode } from 'lucide-react'
import badgeArt from '../../../assets/ruknMeet/badge.webp'
import badgeArtNoPhoto from '../../../assets/ruknMeet/badge-no-photo.webp'
import { useRuknPhotos } from '../../../hooks/useRuknPhotos'
import RuknPhoto from '../RuknPhoto'

// What page 1 of the badge file looks like. Sizes follow the PDF writer
// (backend utils/ruknMeetBadgePdf.js): an A3 sheet in mm, and badge positions in
// the artwork's own 6000 x 9000 pixels.
const SHEET = { w: 297, h: 420 }
const SLOTS = Array.from({ length: 9 }, (_, i) => ({
  left: `${((12 + (i % 3) * 91) / SHEET.w) * 100}%`,
  top: `${((5.25 + Math.floor(i / 3) * 136.5) / SHEET.h) * 100}%`,
  width: `${(91 / SHEET.w) * 100}%`,
  height: `${(136.5 / SHEET.h) * 100}%`,
}))
const box = (x, y, w, h) => ({
  left: `${x / 60}%`, top: `${y / 90}%`, width: `${w / 60}%`, height: `${h / 90}%`
})
const PHOTO = box(2437, 3799, 1260, 1500)
const AGENDA_QR = box(548.5, 7918.5, 830, 830)
const PASS_QR = box(4574, 7393, 1000, 1000)
const FIELD_X = 1390
const FIELDS = [
  { baseline: 5778, right: 5550, text: (m) => m.name },
  { baseline: 6389, right: 5550, text: (m) => m.unit || m.area },
  { baseline: 6999, right: 5550, text: (m) => m.district },
  { baseline: 7606, right: 3745, text: (m) => m.ruknId },
]

// Long names shrink to the line, as they do in print.
const fieldStyle = ({ baseline, right }, text) => {
  const size = Math.min(320, (right - FIELD_X) / Math.max(1, text.length * 0.52))
  return {
    left: `${FIELD_X / 60}%`,
    top: `${baseline / 90}%`,
    fontSize: `${size / 60}cqw`,
    fontFamily: "'Roboto Condensed', 'Arial Narrow', 'MalayalamUI', sans-serif",
  }
}

const Badge = ({ member, photoUrl, style }) => (
  <div className="absolute overflow-hidden bg-cover" style={{ ...style, backgroundImage: `url(${member && !photoUrl ? badgeArtNoPhoto : badgeArt})`, containerType: 'inline-size' }}>
    {member && (
      <>
        {photoUrl && (
          <div className="absolute overflow-hidden rounded-[14%/12%]" style={PHOTO}>
            <RuknPhoto url={photoUrl} />
          </div>
        )}
        {FIELDS.map((field) => {
          const text = field.text(member) || ''
          return (
            <span key={field.baseline} style={fieldStyle(field, text)}
              className="absolute -translate-y-[82%] whitespace-nowrap font-bold leading-none text-[#0b1a4a]">
              {text}
            </span>
          )
        })}
        <QrCode className="absolute !h-auto text-black" style={AGENDA_QR} strokeWidth={2.2} />
        <QrCode className="absolute !h-auto text-black" style={PASS_QR} strokeWidth={2.2} />
      </>
    )}
  </div>
)

// `members` are the first badges in print order, `count` how many the file has.
const SheetPreview = ({ members, count, loading }) => {
  const onPage = Math.min(count, SLOTS.length)
  const shown = members.slice(0, onPage)
  const photoOf = useRuknPhotos(useMemo(() => members.map((member) => member.ruknId), [members]))
  const pages = Math.ceil(count / SLOTS.length)

  return (
    <section aria-label="Preview of the first page" className="rounded-2xl bg-[#E8ECF5] p-3 sm:p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-gray-900">
          {count ? `Page 1 of ${pages.toLocaleString('en-IN')}` : 'Print preview'}
        </h2>
        <p className="text-xs text-gray-600">A3, 9 badges a page</p>
      </div>
      <div
        className="relative mx-auto w-full max-w-[560px] overflow-hidden bg-white shadow-[0_1px_2px_rgba(2,7,93,0.18),0_14px_32px_-12px_rgba(2,7,93,0.35)]"
        style={{ aspectRatio: `${SHEET.w} / ${SHEET.h}` }}
      >
        {SLOTS.slice(0, onPage).map((slot, i) => (
          <Badge key={slot.left + slot.top} style={slot}
            member={loading ? null : shown[i]}
            photoUrl={shown[i] && photoOf(shown[i].ruknId)?.url} />
        ))}
        {!count && (
          <p className="absolute inset-0 flex items-center justify-center px-10 text-center text-sm text-gray-500">
            The first page appears here once there are badges to print.
          </p>
        )}
      </div>
    </section>
  )
}

export default SheetPreview
