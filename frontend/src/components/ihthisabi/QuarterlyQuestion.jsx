import React from 'react'
import { Star } from 'lucide-react'
import NumericInput from '../NumericInput'

/**
 * One question of a quarterly form, as the member answers it. The submission page
 * and the form builder's preview both render this, so the preview cannot drift.
 */
const QuarterlyQuestion = ({ question, number, value, error, onChange, ref }) => {
  const qId = question.questionId
  const label = question.questionTextMl || question.questionText
  const fieldId = `dynamic-question-${qId}`
  const labelId = `${fieldId}-label`
  const errorId = `${fieldId}-error`
  const describedBy = error ? errorId : undefined
  const commonFieldProps = {
    'aria-labelledby': labelId,
    'aria-describedby': describedBy,
    'aria-invalid': error ? 'true' : undefined,
    'aria-required': question.isRequired ? 'true' : undefined
  }

  const toggleOption = (optionValue, checked) => {
    const current = Array.isArray(value) ? value : []
    onChange(checked ? [...current, optionValue] : current.filter(v => v !== optionValue))
  }

  return (
    <div
      ref={ref}
      className="card bg-white border border-gray-200 rounded-2xl shadow-sm"
    >
      <div className="card-header rounded-t-2xl px-3 py-2.5 sm:px-5 sm:py-3">
        <h3 id={labelId} className="text-[13px] font-semibold leading-snug text-gray-900 sm:text-base">
          {number}. {label}
          {question.isRequired && <><span className="text-red-500 ml-1">*</span><span className="sr-only"> required</span></>}
        </h3>
      </div>
      <div className="card-body p-3 sm:p-6">
        {question.answerType === 'text' && (
          <input id={fieldId} {...commonFieldProps} type="text" value={value || ''} onChange={(e) => onChange(e.target.value)}
            className="form-input w-full rounded-lg border border-gray-300 px-3 py-2.5 text-base focus:border-primary focus:ring-2 focus:ring-primary/20 sm:rounded-xl sm:px-4 sm:py-3 sm:text-sm"
            placeholder={question.placeholder || ''} maxLength={question.maxLength || 500} />
        )}

        {question.answerType === 'textarea' && (
          <textarea id={fieldId} {...commonFieldProps} value={value || ''} onChange={(e) => onChange(e.target.value)}
            className="form-input min-h-[76px] w-full rounded-lg border border-gray-300 px-3 py-2.5 text-base focus:border-primary focus:ring-2 focus:ring-primary/20 sm:min-h-[100px] sm:rounded-xl sm:px-4 sm:py-3 sm:text-sm"
            placeholder={question.placeholder || ''} maxLength={question.maxLength || 1000} rows={4} />
        )}

        {question.answerType === 'number' && (
          <NumericInput id={fieldId} {...commonFieldProps} type="number" value={value ?? ''} onChange={(e) => onChange(e.target.value)}
            className="form-input w-full max-w-[9rem] rounded-lg border border-gray-300 px-3 py-2.5 text-base focus:border-primary focus:ring-2 focus:ring-primary/20 sm:max-w-xs sm:rounded-xl sm:px-4 sm:py-3 sm:text-sm"
            placeholder={question.placeholder || '0'}
            min={question.min ?? 0} max={question.max ?? 100000} />
        )}

        {question.answerType === 'radio' && (
          <fieldset className="space-y-2 sm:space-y-3" aria-describedby={describedBy} aria-invalid={error ? 'true' : undefined} aria-required={question.isRequired ? 'true' : undefined}>
            <legend className="sr-only">{label}</legend>
            {question.options?.map((opt, optIndex) => (
              <label key={opt.value} className="group flex cursor-pointer items-center gap-2.5 py-1 sm:py-0">
                <input id={`${fieldId}-option-${optIndex}`} {...commonFieldProps} aria-labelledby={`${labelId} ${fieldId}-option-label-${optIndex}`} type="radio" name={qId} value={opt.value} checked={value === opt.value}
                  onChange={() => onChange(opt.value)}
                  className="h-4 w-4 shrink-0 border-gray-300 text-primary focus:ring-primary sm:h-5 sm:w-5" />
                <span id={`${fieldId}-option-label-${optIndex}`} className="text-[13px] text-gray-700 group-hover:text-gray-900 sm:text-base">{opt.labelMl || opt.label}</span>
              </label>
            ))}
          </fieldset>
        )}

        {question.answerType === 'dropdown' && (
          <select id={fieldId} {...commonFieldProps} value={value || ''} onChange={(e) => onChange(e.target.value)}
            className="form-select w-full rounded-lg border border-gray-300 px-3 py-2.5 text-base focus:border-primary focus:ring-2 focus:ring-primary/20 sm:max-w-sm sm:rounded-xl sm:px-4 sm:py-3 sm:text-sm">
            <option value="">Select...</option>
            {question.options?.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.labelMl || opt.label}</option>
            ))}
          </select>
        )}

        {question.answerType === 'checkbox' && (
          <fieldset className="space-y-2 sm:space-y-3" aria-describedby={describedBy} aria-invalid={error ? 'true' : undefined} aria-required={question.isRequired ? 'true' : undefined}>
            <legend className="sr-only">{label}</legend>
            {question.options?.map((opt, optIndex) => (
              <label key={opt.value} className="group flex cursor-pointer items-center gap-2.5 py-1 sm:py-0">
                <input id={`${fieldId}-option-${optIndex}`} {...commonFieldProps} aria-labelledby={`${labelId} ${fieldId}-option-label-${optIndex}`} type="checkbox" checked={Array.isArray(value) && value.includes(opt.value)}
                  onChange={(e) => toggleOption(opt.value, e.target.checked)}
                  className="h-4 w-4 shrink-0 rounded border-gray-300 text-primary focus:ring-primary sm:h-5 sm:w-5" />
                <span id={`${fieldId}-option-label-${optIndex}`} className="text-[13px] text-gray-700 group-hover:text-gray-900 sm:text-base">{opt.labelMl || opt.label}</span>
              </label>
            ))}
          </fieldset>
        )}

        {question.answerType === 'star' && (
          <div className="flex items-center gap-2 sm:gap-1">
            {Array.from({ length: question.max || 5 }, (_, i) => i + 1).map(star => (
              <button key={star} type="button" onClick={() => onChange(star)}
                className="p-2 sm:p-0 focus:outline-none transition-colors">
                <Star className={`h-7 w-7 sm:h-8 sm:w-8 ${star <= (value || 0) ? 'text-yellow-400 fill-yellow-400' : 'text-gray-300'}`} />
              </button>
            ))}
            {value > 0 && <span className="ml-2 text-sm text-gray-500">{value}/{question.max || 5}</span>}
          </div>
        )}

        {question.answerType === 'group' && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-4">
            {question.subFields?.map((sf, sfIdx) => {
              const effectiveFieldId = sf.fieldId || `field_${sfIdx}`
              return (
                <div key={effectiveFieldId}>
                  <label id={`${fieldId}-${effectiveFieldId}-label`} htmlFor={`${fieldId}-${effectiveFieldId}`} className="mb-1 block text-[11px] font-medium text-gray-600 sm:text-sm">{sf.labelMl || sf.label}</label>
                  <NumericInput id={`${fieldId}-${effectiveFieldId}`} aria-labelledby={`${labelId} ${fieldId}-${effectiveFieldId}-label`} aria-describedby={describedBy} aria-invalid={error ? 'true' : undefined} type={sf.type === 'number' ? 'number' : 'text'}
                    value={(value || {})[effectiveFieldId] ?? ''}
                    onChange={(e) => onChange({ ...(value || {}), [effectiveFieldId]: e.target.value })}
                    className="form-input w-full rounded-lg border border-gray-300 px-3 py-2.5 text-base focus:border-primary focus:ring-2 focus:ring-primary/20 sm:rounded-xl sm:px-4 sm:py-3 sm:text-sm"
                    placeholder={sf.placeholder || (sf.type === 'number' ? '0' : '')}
                    min={sf.type === 'number' ? (sf.min ?? 0) : undefined}
                    max={sf.type === 'number' ? (sf.max ?? 100000) : undefined} />
                </div>
              )
            })}
          </div>
        )}
        {error && <p id={errorId} className="form-error mt-2">{error}</p>}
      </div>
    </div>
  )
}

export default QuarterlyQuestion
