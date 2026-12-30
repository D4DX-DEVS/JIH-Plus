import {
  AlignLeft, CircleDot, Hash, Rows3, SquareCheck, SquareChevronDown, Star, Type
} from 'lucide-react'

// Model helpers for the quarterly form builder (Form Management).

export const QUARTER_NAMES = { 1: 'Q1 (Jan-Mar)', 2: 'Q2 (Apr-Jun)', 3: 'Q3 (Jul-Sep)', 4: 'Q4 (Oct-Dec)' }

export const ANSWER_TYPES = [
  { value: 'text', label: 'Text Field', hint: 'One line of text', icon: Type },
  { value: 'textarea', label: 'Description Box', hint: 'A longer written answer', icon: AlignLeft },
  { value: 'number', label: 'Number Field', hint: 'A count or amount', icon: Hash },
  { value: 'radio', label: 'Radio Buttons', hint: 'Pick one from a list', icon: CircleDot },
  { value: 'checkbox', label: 'Checkbox', hint: 'Pick any that apply', icon: SquareCheck },
  { value: 'dropdown', label: 'Dropdown', hint: 'Pick one from a menu', icon: SquareChevronDown },
  { value: 'star', label: 'Star Rating', hint: 'Rate with stars', icon: Star },
  { value: 'group', label: 'Grouped Fields', hint: 'Several small fields together', icon: Rows3 }
]

export const answerTypeLabel = (value) => ANSWER_TYPES.find(t => t.value === value)?.label || value

export const hasOptions = (question) => ['radio', 'dropdown', 'checkbox'].includes(question.answerType)

const newId = (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`

// `_key` and `_auto` live only in the editor and are stripped by toPayload.
// `_key` identifies a row while it is dragged; `_auto` means the saved id still
// follows the label. Rows loaded from the server never follow it, because
// members' answers are stored under that id.
export const makeOption = () => ({ _key: newId('o'), _auto: true, value: '', label: '', labelMl: '' })
export const makeSubField = () => ({ _key: newId('s'), _auto: true, fieldId: '', label: '', labelMl: '', type: 'number', placeholder: '' })

export const withAnswerType = (question, answerType) => ({
  ...question,
  answerType,
  options: hasOptions({ answerType }) && !question.options?.length ? [makeOption(), makeOption()] : question.options || [],
  subFields: answerType === 'group' && !question.subFields?.length ? [makeSubField(), makeSubField()] : question.subFields || []
})

export const makeQuestion = (answerType = 'text') => withAnswerType({
  questionId: newId('q'),
  questionText: '',
  isRequired: true,
  section: '',
  sectionMl: '',
  placeholder: ''
}, answerType)

const withKeys = (question) => ({
  ...question,
  options: (question.options || []).map(o => ({ ...o, _key: newId('o') })),
  subFields: (question.subFields || []).map(s => ({ ...s, _key: newId('s') }))
})

// A copy is a new question: it gets its own id so its answers are stored apart.
export const cloneQuestion = (question) => ({ ...withKeys(question), questionId: newId('q') })

export const toEditorForm = (form) => ({
  ...form,
  questions: [...(form.questions || [])].sort((a, b) => a.order - b.order).map(withKeys)
})

const stripEditorKeys = (item) => {
  const clean = { ...item }
  delete clean._key
  delete clean._auto
  return clean
}

export const toPayload = ({ title, quarter, year, status, questions }) => ({
  title,
  quarter,
  year,
  status,
  questions: questions.map((q, i) => ({
    ...q,
    order: i + 1,
    options: hasOptions(q) ? q.options.map(stripEditorKeys) : [],
    subFields: q.answerType === 'group' ? q.subFields.map(stripEditorKeys) : [],
    min: q.answerType === 'number' ? q.min : undefined,
    max: ['number', 'star'].includes(q.answerType) ? q.max : undefined,
    maxLength: ['text', 'textarea'].includes(q.answerType) ? q.maxLength : undefined
  }))
})

// ── Options and sub-fields ───────────────────────────────────────────────────

const uniqueId = (base, taken) => {
  let id = base
  for (let n = 2; taken.includes(id); n += 1) id = `${base}_${n}`
  return id
}

// Malayalam labels have no latin letters to build an id from, so they fall back
// to a plain "option", "option_2", ...
const idFromLabel = (label, fallback, taken) =>
  uniqueId(label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || fallback, taken)

export const editItem = (items, index, patch, idField) => items.map((item, i) => {
  if (i !== index) return item
  const next = { ...item, ...patch }
  if (idField in patch) {
    next._auto = false
  } else if ('label' in patch && item._auto) {
    const taken = items.filter((_, j) => j !== index).map(other => other[idField])
    next[idField] = idFromLabel(next.label, idField === 'value' ? 'option' : 'field', taken)
  }
  return next
})

export const duplicateItem = (items, index, idField) => {
  const source = items[index]
  const copy = {
    ...source,
    _key: newId('c'),
    _auto: true,
    [idField]: source[idField] && uniqueId(source[idField], items.map(item => item[idField]))
  }
  return [...items.slice(0, index + 1), copy, ...items.slice(index + 1)]
}

// ── Checks before saving ─────────────────────────────────────────────────────

const itemsProblem = (items, idField, noun, idName) => {
  if (!items?.length) return `add at least one ${noun}`
  for (let i = 0; i < items.length; i += 1) {
    if (!items[i].label?.trim()) return `${noun} ${i + 1} needs a label`
    if (!items[i][idField]?.trim()) return `${noun} ${i + 1} needs a ${idName}`
    const first = items.findIndex(item => item[idField] === items[i][idField])
    if (first !== i) return `${noun}s ${first + 1} and ${i + 1} have the same ${idName}, so their answers would mix`
  }
  return null
}

/** The first thing stopping this form from being saved, or null. */
export const findProblem = (form) => {
  if (!form.title?.trim()) return { message: 'Title is required' }
  if (!form.questions.length) return { message: 'Add at least one question' }
  for (let i = 0; i < form.questions.length; i += 1) {
    const q = form.questions[i]
    let problem = null
    if (!q.questionText?.trim()) problem = 'question text is required'
    else if (hasOptions(q)) problem = itemsProblem(q.options, 'value', 'option', 'saved value')
    else if (q.answerType === 'group') problem = itemsProblem(q.subFields, 'fieldId', 'sub-field', 'field ID')
    if (problem) return { message: `Question ${i + 1}: ${problem}`, questionId: q.questionId }
  }
  return null
}
