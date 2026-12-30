import React from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowDown, ArrowUp, Check, ChevronDown, Copy, CopyPlus, Eye, GripVertical, Trash2 } from 'lucide-react'
import NumericInput from '../../NumericInput'
import { ANSWER_TYPES, answerTypeLabel, hasOptions, withAnswerType } from '../../../utils/ihthisabi/quarterlyForm'
import AnswerItemsEditor from './AnswerItemsEditor'
import Field, { INPUT } from './Field'
import { HANDLE } from './sortable'

/** Number, text and type of a question: the part that shows while it is collapsed. */
export const QuestionSummary = ({ question, number }) => (
  <span className="min-w-0 flex-1 text-left">
    <span className="block text-sm font-medium leading-snug text-gray-900 [overflow-wrap:anywhere]">
      <span className="mr-1.5 text-gray-500">{number}.</span>
      {question.questionText || <span className="text-gray-400">Untitled question</span>}
    </span>
    <span className="mt-1 flex flex-wrap items-center gap-1">
      <span className="ih-chip bg-primary/10 text-primary-700">{answerTypeLabel(question.answerType)}</span>
      <span className="ih-chip bg-gray-100 text-gray-600">{question.isRequired ? 'Required' : 'Optional'}</span>
      {question.section && <span className="ih-chip bg-gray-100 text-gray-600">{question.section}</span>}
    </span>
  </span>
)

// Icon and word on phones, where there is no hover to explain an icon; icon only above.
const Action = ({ icon, label, title, tone = 'hover:bg-gray-100 hover:text-gray-800', ...props }) => (
  <button type="button" title={title} aria-label={title} {...props}
    className={`flex min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-xs text-gray-600 transition-colors disabled:opacity-30 sm:h-8 sm:w-8 sm:min-w-0 sm:rounded-full sm:text-gray-500 ${tone}`}>
    {React.createElement(icon, { className: 'h-4 w-4', 'aria-hidden': true })}
    <span className="sm:hidden">{label}</span>
  </button>
)

const QuestionCard = ({
  question, number, isLast, expanded, locked, isCopied,
  onToggle, onChange, onMove, onPreview, onCopy, onDuplicate, onRemove
}) => {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: question.questionId, disabled: locked })
  // A tall open card is impossible to aim, so it folds while it is dragged.
  const open = expanded && !isDragging
  const set = (field) => (e) => onChange({ [field]: e.target.value })
  const setNumber = (field) => (e) => onChange({ [field]: e.target.value === '' ? undefined : Number(e.target.value) })

  return (
    <div ref={setNodeRef} id={`form-question-${question.questionId}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`ih-surface scroll-mt-3 ${isDragging ? 'opacity-40' : ''} ${isCopied ? 'outline-2 outline-primary/60' : ''}`}>
      <div className="flex flex-wrap items-center gap-x-1 p-1.5 sm:flex-nowrap sm:px-2">
        <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} disabled={locked}
          title="Drag to reorder" aria-label={`Drag question ${number} to reorder`} className={HANDLE}>
          <GripVertical className="h-4 w-4" />
        </button>

        <button type="button" onClick={onToggle} aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-1.5">
          <QuestionSummary question={question} number={number} />
          <ChevronDown className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>

        <div className={`${open ? 'flex' : 'hidden'} w-full shrink-0 items-center justify-between sm:flex sm:w-auto sm:justify-end sm:gap-0.5`}>
          <Action icon={Eye} label="Preview" title="Preview this question" onClick={onPreview} />
          <Action icon={isCopied ? Check : Copy} label={isCopied ? 'Copied' : 'Copy'} onClick={onCopy}
            title={isCopied ? 'Copied, paste it anywhere' : 'Copy question (paste it in this or another form)'} />
          {!locked && <>
            <Action icon={CopyPlus} label="Duplicate" title="Duplicate below" onClick={onDuplicate} />
            <Action icon={ArrowUp} label="Up" title="Move up" onClick={() => onMove(-1)} disabled={number === 1} />
            <Action icon={ArrowDown} label="Down" title="Move down" onClick={() => onMove(1)} disabled={isLast} />
            <Action icon={Trash2} label="Delete" title="Delete question" onClick={onRemove} tone="hover:bg-red-50 hover:text-red-600" />
          </>}
        </div>
      </div>

      {open && (
        <fieldset disabled={locked} className="min-w-0 space-y-3 border-t border-gray-200 p-3 sm:space-y-4 sm:p-4">
          <Field label="Question text">
            <textarea rows={2} value={question.questionText} placeholder="Type the question"
              onChange={(e) => onChange({ questionText: e.target.value.replace(/\n/g, ' ') })}
              className={`${INPUT} block field-sizing-content resize-none`} />
          </Field>

          <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
            <Field label="Answer type">
              <select value={question.answerType} onChange={(e) => onChange(withAnswerType(question, e.target.value))} className={INPUT}>
                {ANSWER_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </Field>
            <Field label="Section">
              <input type="text" value={question.section || ''} onChange={set('section')} placeholder="Optional" className={INPUT} />
            </Field>
          </div>

          {question.answerType === 'number' && (
            <div className="grid grid-cols-2 gap-3 sm:gap-4">
              <Field label="Lowest value">
                <NumericInput value={question.min ?? ''} onChange={setNumber('min')} placeholder="0" className={INPUT} />
              </Field>
              <Field label="Highest value">
                <NumericInput value={question.max ?? ''} onChange={setNumber('max')} placeholder="No limit" className={INPUT} />
              </Field>
            </div>
          )}

          {['text', 'textarea', 'number'].includes(question.answerType) && (
            <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
              <Field label="Placeholder">
                <input type="text" value={question.placeholder || ''} onChange={set('placeholder')} placeholder="Hint inside the empty box" className={INPUT} />
              </Field>
              {question.answerType !== 'number' && (
                <Field label="Longest answer (characters)">
                  <NumericInput value={question.maxLength ?? ''} onChange={setNumber('maxLength')}
                    placeholder={question.answerType === 'text' ? '500' : '1000'} className={INPUT} />
                </Field>
              )}
            </div>
          )}

          {question.answerType === 'star' && (
            <Field label="Number of stars" className="sm:max-w-xs">
              <NumericInput value={question.max ?? ''} onChange={setNumber('max')} placeholder="5" min="1" max="10" className={INPUT} />
            </Field>
          )}

          {hasOptions(question) && (
            <AnswerItemsEditor kind="option" items={question.options} locked={locked} onChange={(options) => onChange({ options })} />
          )}
          {question.answerType === 'group' && (
            <AnswerItemsEditor kind="subField" items={question.subFields} locked={locked} onChange={(subFields) => onChange({ subFields })} />
          )}

          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium text-gray-700 sm:min-h-0">
            <input type="checkbox" checked={question.isRequired} onChange={(e) => onChange({ isRequired: e.target.checked })}
              className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary" />
            Members must answer this
          </label>
        </fieldset>
      )}
    </div>
  )
}

export default QuestionCard
