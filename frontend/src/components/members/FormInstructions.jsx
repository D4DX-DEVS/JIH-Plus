import React from 'react'
import { Info } from 'lucide-react'
import { cx } from '../../utils/members/format'

/**
 * Instructions written in the form builder for one audience. The server has
 * already filtered them down to what this viewer may read; `label` (builder
 * preview only) names who each one is for.
 */
export default function FormInstructions({ instructions, title = 'Instructions', className = '' }) {
  const list = (instructions || []).filter(item => String(item?.text || '').trim())
  if (!list.length) return null
  return (
    <section aria-label={title} className={cx('flex items-start gap-3 rounded-[1.125rem] bg-royal-50 p-4 ring-1 ring-inset ring-royal-200/70 sm:p-5', className)}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-royal-100 text-royal-700">
        <Info size={18} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1 space-y-2.5">
        <p className="text-sm font-semibold text-royal-900">{title}</p>
        {list.map((item, i) => (
          <div key={item._id || i}>
            {item.label && <p className="text-[11px] font-semibold uppercase tracking-wide text-royal-700">For {item.label}</p>}
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700 [overflow-wrap:anywhere]">{item.text}</p>
          </div>
        ))}
      </div>
    </section>
  )
}
