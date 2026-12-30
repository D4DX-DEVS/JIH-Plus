import React from 'react'
import { X } from 'lucide-react'
import useModalFocus from '../../../hooks/useModalFocus'
import { ANSWER_TYPES } from '../../../utils/ihthisabi/quarterlyForm'

/** Asks how the new question is answered. A bottom sheet on phones, a dialog above. */
const QuestionTypePicker = ({ onSelect, onClose }) => {
  const { dialogRef } = useModalFocus(true, onClose)

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Add question"
        className="flex max-h-[85dvh] w-full max-w-lg flex-col rounded-2xl bg-white pb-[env(safe-area-inset-bottom)] max-sm:rounded-b-none"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-gray-200 py-2 pl-4 pr-2">
          <h3 className="text-base font-semibold text-gray-900">How is it answered?</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="ih-icon-btn hover:bg-gray-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 overflow-y-auto overscroll-contain p-3 sm:p-4">
          {ANSWER_TYPES.map(({ value, label, hint, icon }) => (
            <button key={value} type="button" onClick={() => onSelect(value)}
              className="flex flex-col items-start gap-1 rounded-xl border border-gray-200 p-3 text-left transition-colors hover:border-primary hover:bg-primary/5">
              {React.createElement(icon, { className: 'h-5 w-5 text-primary', 'aria-hidden': true })}
              <span className="text-sm font-semibold text-gray-900">{label}</span>
              <span className="text-xs leading-snug text-gray-500">{hint}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

export default QuestionTypePicker
