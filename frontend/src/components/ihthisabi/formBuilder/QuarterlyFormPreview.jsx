import React, { useState } from 'react'
import { X } from 'lucide-react'
import useModalFocus from '../../../hooks/useModalFocus'
import { hasOptions } from '../../../utils/ihthisabi/quarterlyForm'
import QuarterlyQuestion from '../QuarterlyQuestion'

// Half-written questions still preview: blank rows are left out, a blank title is named.
const forPreview = (question) => ({
  ...question,
  questionText: question.questionText || 'Untitled question',
  options: hasOptions(question) ? question.options.filter(o => o.label || o.labelMl) : [],
  subFields: (question.subFields || []).filter(s => s.label || s.labelMl)
})

/**
 * The form as a member sees it. Answers can be tried out and go nowhere.
 * `questionId` opens it on that question, with a switch to the full form.
 */
const QuarterlyFormPreview = ({ form, questionId, onClose }) => {
  const { dialogRef } = useModalFocus(true, onClose)
  const [single, setSingle] = useState(Boolean(questionId))
  const [answers, setAnswers] = useState({})

  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Form preview"
      className="fixed inset-0 z-50 flex flex-col bg-white pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
      <div className="flex shrink-0 items-center gap-2 border-b border-gray-200 py-2 pl-2 pr-3 sm:px-4">
        <button type="button" onClick={onClose} aria-label="Close preview" className="ih-icon-btn hover:bg-gray-100">
          <X className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="mobile-keep-truncate truncate text-sm font-semibold text-gray-900">{form.title || 'Untitled form'}</p>
          <p className="text-xs text-gray-500">Preview only, nothing is submitted</p>
        </div>
        {questionId && (
          <div className="flex shrink-0 items-center gap-0.5 rounded-full bg-black/[0.045] p-1">
            {[[true, 'Question'], [false, 'Full form']].map(([value, label]) => (
              <button key={label} type="button" onClick={() => setSingle(value)} aria-pressed={single === value}
                className={`mobile-compact-control min-h-[36px] rounded-full px-3 text-xs font-semibold transition-colors sm:min-h-[30px] ${
                  single === value ? 'bg-[#161F2F] text-white' : 'text-gray-600 hover:text-gray-900'
                }`}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className={single ? 'mx-auto max-w-2xl px-3 py-4' : 'ih-page-shell grid gap-3 pb-6 lg:gap-4 xl:grid-cols-2 [&>*]:min-w-0'}>
          {!single && (
            <p className="rounded-2xl border border-dashed border-gray-300 px-4 py-3 text-sm text-gray-500 xl:col-span-2">
              The member&apos;s name, district, area and unit come first, filled in from their profile.
            </p>
          )}
          {form.questions.map((question, i) => (!single || question.questionId === questionId) && (
            <QuarterlyQuestion key={question.questionId} question={forPreview(question)} number={i + 1}
              value={answers[question.questionId]}
              onChange={(value) => setAnswers(prev => ({ ...prev, [question.questionId]: value }))} />
          ))}
        </div>
      </div>
    </div>
  )
}

export default QuarterlyFormPreview
