import React, { useCallback, useEffect, useState } from 'react'
import { DndContext, DragOverlay, MeasuringStrategy, closestCenter } from '@dnd-kit/core'
import { SortableContext, arrayMove, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ClipboardPaste, Eye, GripVertical, Lock, Plus, Save, Send, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { api } from '../../../utils/ihthisabi/api'
import {
  QUARTER_NAMES, cloneQuestion, findProblem, makeQuestion, toEditorForm, toPayload
} from '../../../utils/ihthisabi/quarterlyForm'
import NumericInput from '../../NumericInput'
import ConfirmationModal from '../ConfirmationModal'
import PageHeader from '../PageHeader'
import Field, { INPUT } from './Field'
import QuarterlyFormPreview from './QuarterlyFormPreview'
import QuestionCard, { QuestionSummary } from './QuestionCard'
import QuestionTypePicker from './QuestionTypePicker'
import { useDragSensors, verticalOnly } from './sortable'

const CONFIRMATIONS = {
  remove: { title: 'Delete Question', message: 'This question has content. Deleting it cannot be undone.', confirmText: 'Delete', variant: 'danger' },
  publish: { title: 'Publish Form', message: 'Save and publish this form? Once published, users can submit for this quarter.', confirmText: 'Publish', variant: 'info' },
  leave: { title: 'Discard changes?', message: 'This form has changes that are not saved. Leave without saving them?', confirmText: 'Discard', variant: 'danger' }
}

const PasteSlot = ({ onPaste }) => (
  <div className="flex items-center gap-2">
    <span className="h-px flex-1 bg-primary/30" />
    <button type="button" onClick={onPaste}
      className="mobile-compact-control inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-dashed border-primary/50 px-3 text-xs font-semibold text-primary hover:bg-primary/10 sm:min-h-[28px]">
      <ClipboardPaste className="h-3.5 w-3.5" /> Paste here
    </button>
    <span className="h-px flex-1 bg-primary/30" />
  </div>
)

/**
 * Editor for one quarterly form.
 * `clipboard` is a copied question; the page owns it, so it can be pasted into another form.
 */
const QuarterlyFormEditor = ({ initialForm, clipboard, onClipboardChange, onSaved, onClose }) => {
  const [form, setForm] = useState(() => toEditorForm(initialForm))
  // The form as last saved. Edits always make a new object, so identity tells them apart.
  const [savedForm, setSavedForm] = useState(form)
  const [openId, setOpenId] = useState(form.questions[0]?.questionId)
  const [draggedId, setDraggedId] = useState(null)
  const [pickingType, setPickingType] = useState(false)
  const [preview, setPreview] = useState(null) // { questionId }
  const [confirm, setConfirm] = useState(null) // { type, questionId }
  const [saving, setSaving] = useState(false)
  const sensors = useDragSensors()

  const { questions } = form
  const dirty = form !== savedForm
  const published = form.status === 'published'
  // The server refuses every change to a published form that has been answered.
  const locked = published && form.submissionCount > 0

  const closePreview = useCallback(() => setPreview(null), [])
  const closePicker = useCallback(() => setPickingType(false), [])

  useEffect(() => {
    if (!dirty) return undefined
    const onBeforeUnload = (event) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  const setSetting = (patch) => setForm(prev => ({ ...prev, ...patch }))
  const setQuestions = (updater) => setForm(prev => ({ ...prev, questions: updater(prev.questions) }))

  const revealQuestion = (questionId) => {
    setOpenId(questionId)
    requestAnimationFrame(() => {
      document.getElementById(`form-question-${questionId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  const insertQuestion = (index, question) => {
    setQuestions(prev => [...prev.slice(0, index), question, ...prev.slice(index)])
    revealQuestion(question.questionId)
  }

  const moveQuestion = (from, to) => setQuestions(prev => arrayMove(prev, from, to))

  const removeQuestion = (questionId) => setQuestions(prev => prev.filter(q => q.questionId !== questionId))

  const requestRemove = (question) => {
    if (questions.length <= 1) { toast.error('Form must have at least one question'); return }
    const hasContent = question.questionText.trim() || question.options.some(o => o.label) || question.subFields.some(s => s.label)
    if (hasContent) setConfirm({ type: 'remove', questionId: question.questionId })
    else removeQuestion(question.questionId)
  }

  const handleDragEnd = ({ active, over }) => {
    setDraggedId(null)
    if (!over || active.id === over.id) return
    const position = (id) => questions.findIndex(q => q.questionId === id)
    moveQuestion(position(active.id), position(over.id))
  }

  const isValid = () => {
    const problem = findProblem(form)
    if (!problem) return true
    toast.error(problem.message)
    if (problem.questionId) revealQuestion(problem.questionId)
    return false
  }

  const save = async ({ publish = false } = {}) => {
    if (!isValid()) return
    setSaving(true)
    // Edits typed while a request runs stay in `form` and keep it unsaved.
    let sent = form
    const markSaved = (patch) => {
      const before = sent
      const next = { ...before, ...patch }
      sent = next
      setSavedForm(next)
      setForm(prev => (prev === before ? next : { ...prev, ...patch }))
    }
    try {
      if (form._id) {
        await api.put(`/ihthisabi/application-forms/${form._id}`, toPayload(form))
        markSaved({})
      } else {
        const res = await api.post('/ihthisabi/application-forms', toPayload(form))
        markSaved({ _id: res.data.data._id })
      }
      if (publish) {
        await api.put(`/ihthisabi/application-forms/${sent._id}/publish`)
        markSaved({ status: 'published' })
      }
      toast.success(publish ? 'Form published successfully' : published ? 'Changes saved' : 'Draft saved')
    } catch (err) {
      toast.error(err.response?.data?.message || (publish ? 'Failed to publish form' : 'Failed to save form'))
    } finally {
      setSaving(false)
      onSaved()
    }
  }

  const confirmed = async () => {
    if (confirm.type === 'leave') { onClose(); return }
    if (confirm.type === 'remove') removeQuestion(confirm.questionId)
    if (confirm.type === 'publish') await save({ publish: true })
    setConfirm(null)
  }

  const dragged = questions.findIndex(q => q.questionId === draggedId)
  const saveLabel = saving ? 'Saving...' : published ? 'Save Changes' : 'Save Draft'
  const askToPublish = () => { if (isValid()) setConfirm({ type: 'publish' }) }
  const openPreview = (questionId) => setPreview({ questionId })

  return (
    <div className="ih-screen bg-gray-50">
      <div className="ih-page-shell">
        <PageHeader
          title={form._id ? 'Edit Form' : 'New Form'}
          onPhone="all"
          back={{ label: 'Back to Forms', onClick: () => (dirty ? setConfirm({ type: 'leave' }) : onClose()) }}
          actions={
            // On phones these sit in the bar at the bottom of the screen instead.
            <div className="hidden items-center gap-2 sm:flex">
              <button type="button" onClick={() => openPreview(null)} className="ih-band-btn ih-band-btn-quiet">
                <Eye className="h-4 w-4" /> Preview Form
              </button>
              {!locked && (
                <button type="button" onClick={() => save()} disabled={saving} className={`ih-band-btn ${published ? '' : 'ih-band-btn-quiet'}`}>
                  <Save className="h-4 w-4" /> {saveLabel}
                </button>
              )}
              {!published && (
                <button type="button" onClick={askToPublish} disabled={saving} className="ih-band-btn">
                  <Send className="h-4 w-4" /> Publish
                </button>
              )}
            </div>
          }
        />

        <div className="grid gap-3 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-4">
          <fieldset disabled={locked} className="ih-surface min-w-0 self-start p-3 sm:p-4 lg:sticky lg:top-4">
            <h2 className="mb-3 text-base font-semibold text-gray-900">Form settings</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-[3fr_2fr]">
              <Field label="Form title" className="col-span-2">
                <input type="text" value={form.title || ''} onChange={(e) => setSetting({ title: e.target.value })}
                  placeholder="Enter form title" className={INPUT} />
              </Field>
              <Field label="Quarter">
                <select value={form.quarter} onChange={(e) => setSetting({ quarter: Number(e.target.value) })} className={INPUT}>
                  {[1, 2, 3, 4].map(q => <option key={q} value={q}>{QUARTER_NAMES[q]}</option>)}
                </select>
              </Field>
              <Field label="Year">
                <NumericInput value={form.year} onChange={(e) => setSetting({ year: Number(e.target.value) })} min="2020" max="2050" className={INPUT} />
              </Field>
            </div>
            {locked ? (
              <p className="mt-3 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                <span>This form already has {form.submissionCount} submission{form.submissionCount === 1 ? '' : 's'}, so it can no longer be changed. You can still preview it and copy its questions into another form.</span>
              </p>
            ) : published && (
              <p className="mt-3 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
                This form is published. Members see your changes as soon as you save them.
              </p>
            )}
          </fieldset>

          <section className="min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-gray-900">Questions ({questions.length})</h2>
              {!locked && (
                <button type="button" onClick={() => setPickingType(true)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#161F2F] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1a2538]">
                  <Plus className="h-4 w-4" /> Add Question
                </button>
              )}
            </div>

            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              modifiers={[verticalOnly]}
              measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
              onDragStart={({ active }) => setDraggedId(active.id)}
              onDragEnd={handleDragEnd}
              onDragCancel={() => setDraggedId(null)}
            >
              <SortableContext items={questions.map(q => q.questionId)} strategy={verticalListSortingStrategy}>
                {questions.map((question, i) => (
                  <React.Fragment key={question.questionId}>
                    {clipboard && !locked && <PasteSlot onPaste={() => insertQuestion(i, cloneQuestion(clipboard))} />}
                    <QuestionCard
                      question={question}
                      number={i + 1}
                      isLast={i === questions.length - 1}
                      expanded={openId === question.questionId}
                      locked={locked}
                      isCopied={clipboard?.questionId === question.questionId}
                      onToggle={() => setOpenId(openId === question.questionId ? null : question.questionId)}
                      onChange={(patch) => setQuestions(prev => prev.map(q => (q.questionId === question.questionId ? { ...q, ...patch } : q)))}
                      onMove={(step) => { moveQuestion(i, i + step); revealQuestion(question.questionId) }}
                      onPreview={() => openPreview(question.questionId)}
                      onCopy={() => onClipboardChange(question)}
                      onDuplicate={() => insertQuestion(i + 1, cloneQuestion(question))}
                      onRemove={() => requestRemove(question)}
                    />
                  </React.Fragment>
                ))}
              </SortableContext>
              <DragOverlay>
                {dragged >= 0 && (
                  <div className="flex items-center gap-1 rounded-2xl border border-primary bg-white/95 p-1.5 shadow-lg sm:px-2">
                    <span className="ih-icon-btn"><GripVertical className="h-4 w-4" /></span>
                    <span className="flex min-w-0 flex-1 px-1 py-1.5"><QuestionSummary question={questions[dragged]} number={dragged + 1} /></span>
                  </div>
                )}
              </DragOverlay>
            </DndContext>

            {clipboard && !locked && <PasteSlot onPaste={() => insertQuestion(questions.length, cloneQuestion(clipboard))} />}

            {!locked && (
              <button type="button" onClick={() => setPickingType(true)}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-gray-300 py-3 text-sm font-medium text-gray-600 transition-colors hover:border-primary hover:text-primary">
                <Plus className="h-4 w-4" /> Add Another Question
              </button>
            )}
          </section>
        </div>

        <div className="sticky bottom-0 z-20 mt-3 space-y-2 max-sm:-bottom-2">
          {clipboard && (
            <div className="flex items-center gap-2 rounded-xl border border-primary/30 bg-primary-50 py-1 pl-3 pr-1">
              <ClipboardPaste className="h-4 w-4 shrink-0 text-primary" />
              <div className="min-w-0 flex-1 py-1 text-xs text-primary-800">
                <p className="mobile-keep-truncate truncate font-semibold">Copied: {clipboard.questionText || 'Untitled question'}</p>
                <p>{locked ? 'Open another form to paste it there.' : 'Choose “Paste here” where it should go, in this or another form.'}</p>
              </div>
              <button type="button" onClick={() => onClipboardChange(null)} aria-label="Clear copied question" className="ih-icon-btn hover:bg-primary/10">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          <div className="-mx-3 flex gap-2 border-t border-gray-200 bg-white px-3 pb-4 pt-2 sm:hidden">
            <button type="button" onClick={() => openPreview(null)} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-gray-300 text-sm font-semibold text-gray-700">
              <Eye className="h-4 w-4" /> Preview
            </button>
            {!locked && (
              <button type="button" onClick={() => save()} disabled={saving}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-full text-sm font-semibold disabled:opacity-60 ${published ? 'bg-[#02075D] text-white' : 'border border-gray-300 text-gray-700'}`}>
                <Save className="h-4 w-4" /> {saving ? 'Saving...' : 'Save'}
              </button>
            )}
            {!published && (
              <button type="button" onClick={askToPublish} disabled={saving}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#02075D] text-sm font-semibold text-white disabled:opacity-60">
                <Send className="h-4 w-4" /> Publish
              </button>
            )}
          </div>
        </div>
      </div>

      {pickingType && (
        <QuestionTypePicker onClose={closePicker}
          onSelect={(type) => { setPickingType(false); insertQuestion(questions.length, makeQuestion(type)) }} />
      )}
      {preview && <QuarterlyFormPreview form={form} questionId={preview.questionId} onClose={closePreview} />}
      <ConfirmationModal
        isOpen={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        onConfirm={confirmed}
        isLoading={saving}
        {...CONFIRMATIONS[confirm?.type]}
      />
    </div>
  )
}

export default QuarterlyFormEditor
