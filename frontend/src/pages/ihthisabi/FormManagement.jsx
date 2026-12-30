import NumericInput from "../../components/NumericInput";
import React, { useState, useEffect, useCallback } from 'react'
import PageHeader from '../../components/ihthisabi/PageHeader'
import { api } from '../../utils/ihthisabi/api'
import { QUARTER_NAMES, makeQuestion } from '../../utils/ihthisabi/quarterlyForm'
import ConfirmationModal from '../../components/ihthisabi/ConfirmationModal'
import QuarterlyFormEditor from '../../components/ihthisabi/formBuilder/QuarterlyFormEditor'
import QuarterlyFormPreview from '../../components/ihthisabi/formBuilder/QuarterlyFormPreview'
import toast from 'react-hot-toast'
import { Plus, Edit2, Trash2, Copy, Eye, FileText, Send } from 'lucide-react'

const QUARTER_PERIODS = { 1: 'Jan – Mar', 2: 'Apr – Jun', 3: 'Jul – Sep', 4: 'Oct – Dec' }

const FormManagement = () => {
  const [forms, setForms] = useState([])
  const [loading, setLoading] = useState(true)
  const [editingForm, setEditingForm] = useState(null) // the open form; null shows the list
  const [previewForm, setPreviewForm] = useState(null)
  const [clipboard, setClipboard] = useState(null) // copied question, kept while switching forms
  const [nextQuarterInfo, setNextQuarterInfo] = useState(null)
  const [showCloneModal, setShowCloneModal] = useState(false)
  const [cloneSource, setCloneSource] = useState(null)
  const [cloneTarget, setCloneTarget] = useState({ quarter: 1, year: 2026 })
  const [confirmAction, setConfirmAction] = useState(null) // { type: 'delete' | 'publish', formId }
  const [confirmLoading, setConfirmLoading] = useState(false)

  const fetchForms = useCallback(async () => {
    try {
      setLoading(true)
      const res = await api.get('/ihthisabi/application-forms')
      setForms(res.data.data || [])
    } catch (err) {
      toast.error('Failed to load forms')
    } finally {
      setLoading(false)
    }
  }, [])

  const fetchNextQuarter = useCallback(async () => {
    try {
      const res = await api.get('/ihthisabi/application-forms/next-quarter')
      setNextQuarterInfo(res.data.data)
    } catch (err) {
      console.error('Failed to fetch next quarter info:', err)
    }
  }, [])

  useEffect(() => {
    fetchForms()
    fetchNextQuarter()
  }, [fetchForms, fetchNextQuarter])

  // Close clone modal on Escape
  useEffect(() => {
    if (!showCloneModal) return
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setShowCloneModal(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [showCloneModal])

  const handleCreateNew = () => {
    const defaultQ = nextQuarterInfo?.nextQuarter?.quarter || 1
    const defaultY = nextQuarterInfo?.nextQuarter?.year || new Date().getFullYear()
    setEditingForm({
      title: `${QUARTER_NAMES[defaultQ]?.split(' ')[0] || 'Q1'} ${defaultY} Form`,
      quarter: defaultQ,
      year: defaultY,
      status: 'draft',
      questions: [makeQuestion()]
    })
  }

  const handleEdit = async (formId) => {
    try {
      const res = await api.get(`/ihthisabi/application-forms/${formId}`)
      setEditingForm(res.data.data)
    } catch (err) {
      toast.error('Failed to load form')
    }
  }

  const handleDelete = async (formId) => {
    setConfirmLoading(true)
    try {
      await api.delete(`/ihthisabi/application-forms/${formId}`)
      toast.success('Form deleted')
      fetchForms()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to delete form')
    } finally {
      setConfirmLoading(false)
      setConfirmAction(null)
    }
  }

  const handleClone = (form) => {
    setCloneSource(form)
    const nq = nextQuarterInfo?.nextQuarter
    setCloneTarget({ quarter: nq?.quarter || 1, year: nq?.year || new Date().getFullYear() })
    setShowCloneModal(true)
  }

  const confirmClone = async () => {
    try {
      await api.post(`/ihthisabi/application-forms/${cloneSource._id}/clone`, {
        quarter: cloneTarget.quarter,
        year: cloneTarget.year,
        title: `${QUARTER_NAMES[cloneTarget.quarter]?.split(' ')[0] || 'Q' + cloneTarget.quarter} ${cloneTarget.year} Form`
      })
      toast.success('Form cloned successfully')
      setShowCloneModal(false)
      fetchForms()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to clone form')
    }
  }

  const handlePublish = async (formId) => {
    setConfirmLoading(true)
    try {
      await api.put(`/ihthisabi/application-forms/${formId}/publish`)
      toast.success('Form published successfully')
      fetchForms()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to publish form')
    } finally {
      setConfirmLoading(false)
      setConfirmAction(null)
    }
  }

  const closePreview = useCallback(() => setPreviewForm(null), [])

  if (editingForm) {
    return (
      <QuarterlyFormEditor
        initialForm={editingForm}
        clipboard={clipboard}
        onClipboardChange={setClipboard}
        onSaved={fetchForms}
        onClose={() => setEditingForm(null)}
      />
    )
  }

  return (
    <div className="ih-screen bg-gray-50">
      <div className="ih-page-shell">
        <PageHeader
          title="Form Management"
          subtitle="Create and manage quarterly submission forms"
          actions={
            <button onClick={handleCreateNew} className="ih-band-btn">
              <Plus className="h-4 w-4" /> Create New Form
            </button>
          }
        />

        <button onClick={handleCreateNew} title="New form" aria-label="New form" className="ih-fab">
          <Plus className="h-5 w-5" />
        </button>

        {nextQuarterInfo && (
          <div className="ih-surface mb-3 grid grid-cols-2 divide-x divide-gray-100 overflow-hidden">
            <div className="px-3 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-gray-400">Open for submission</p>
              <p className="mt-0.5 text-[13px] font-bold text-gray-900 sm:text-sm">
                Q{nextQuarterInfo.currentSubmissionQuarter?.quarter} {nextQuarterInfo.currentSubmissionQuarter?.year}
              </p>
            </div>
            <div className="px-3 py-2.5">
              <p className="text-[10px] font-medium uppercase tracking-wide text-gray-400">Next to assign</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-[13px] font-bold text-gray-900 sm:text-sm">
                Q{nextQuarterInfo.nextQuarter?.quarter} {nextQuarterInfo.nextQuarter?.year}
                {nextQuarterInfo.formExists && (
                  <span className="ih-chip bg-green-50 font-semibold text-green-700">Ready</span>
                )}
              </p>
            </div>
          </div>
        )}

        {/* Forms List */}
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
          </div>
        ) : forms.length === 0 ? (
          <div className="ih-surface px-4 py-8 text-center sm:py-12">
            <FileText className="w-9 h-9 text-gray-300 mx-auto mb-2" />
            <h3 className="text-sm font-medium text-gray-900 mb-1">No forms created yet</h3>
            <p className="text-xs text-gray-500 mb-4">Create your first dynamic form to get started</p>
            <button onClick={handleCreateNew}
              className="inline-flex min-h-[44px] sm:min-h-0 items-center rounded-full bg-[#161F2F] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1a2538]">
              <Plus className="w-4 h-4 mr-2" /> Create Form
            </button>
          </div>
        ) : (
          <div className="ih-list-grid">
            {forms.map(form => {
              const published = form.status === 'published'
              return (
              <div key={form._id} className="flex items-center gap-3 px-3 py-3 transition-colors hover:bg-gray-50 max-sm:flex-wrap sm:px-4 sm:py-3.5">
                <div className={`flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-xl ${
                  published ? 'bg-[#161F2F] text-white' : 'bg-gray-100 text-gray-500'
                }`}>
                  <span className="text-[11px] font-bold leading-none">Q{form.quarter}</span>
                  <span className="mt-0.5 text-[9px] font-medium leading-none opacity-70">{form.year}</span>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <h3 className="min-w-0 truncate text-[13px] font-semibold text-gray-900 sm:text-sm">{form.title}</h3>
                    <span className={`ih-chip ih-chip-dot ${
                      published ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-700'
                    }`}>
                      {published ? 'Published' : 'Draft'}
                    </span>
                  </div>
                  <p className="ih-list-meta mt-1">
                    {QUARTER_PERIODS[form.quarter]} · {form.questions?.length || 0} questions
                    {form.clonedFrom && ' · Cloned'}
                  </p>
                  <p className="ih-list-meta mt-0.5">
                    Updated {new Date(form.updatedAt || form.createdAt).toLocaleDateString()}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-0.5 rounded-full bg-gray-50 p-0.5 max-sm:w-full max-sm:justify-end">
                  <button onClick={() => setPreviewForm(form)} title="Preview"
                    className="ih-action ih-action-view">
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                  <button onClick={() => handleEdit(form._id)} title="Edit"
                    className="ih-action ih-action-edit">
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button onClick={() => handleClone(form)} title="Clone to another quarter"
                    className="ih-action ih-action-neutral">
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  {!published && (
                    <button onClick={() => setConfirmAction({ type: 'publish', formId: form._id })} title="Publish"
                      className="ih-icon-btn hover:bg-green-50 hover:text-green-600">
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button onClick={() => setConfirmAction({ type: 'delete', formId: form._id })} title="Delete"
                    className="ih-action ih-action-delete">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Clone Modal */}
      {showCloneModal && cloneSource && (
        <div
          className="fixed inset-0 bg-black/30 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onClick={() => setShowCloneModal(false)}
        >
          <div className="bg-white rounded-xl max-w-md w-full p-3 sm:p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold text-gray-900 mb-4">Clone Form</h3>
            <p className="text-sm text-gray-500 mb-4">
              Clone "{cloneSource.title}" to a new quarter
            </p>
            <div className="grid grid-cols-2 gap-4 mb-6">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Target Quarter</label>
                <select value={cloneTarget.quarter} onChange={(e) => setCloneTarget(prev => ({ ...prev, quarter: Number(e.target.value) }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary">
                  {[1, 2, 3, 4].map(q => (
                    <option key={q} value={q}>{QUARTER_NAMES[q]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Year</label>
                <NumericInput type="number" value={cloneTarget.year} onChange={(e) => setCloneTarget(prev => ({ ...prev, year: Number(e.target.value) }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary"
                  min="2020" max="2050" />
              </div>
            </div>
            <div className="flex justify-end gap-3">
              <button onClick={() => setShowCloneModal(false)} className="btn-ghost">
                Cancel
              </button>
              <button onClick={confirmClone} className="btn-secondary">
                Clone Form
              </button>
            </div>
          </div>
        </div>
      )}

      {previewForm && <QuarterlyFormPreview form={previewForm} onClose={closePreview} />}

      <ConfirmationModal
        isOpen={!!confirmAction}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => {
          if (confirmAction?.type === 'delete') handleDelete(confirmAction.formId)
          else if (confirmAction?.type === 'publish') handlePublish(confirmAction.formId)
        }}
        title={confirmAction?.type === 'delete' ? 'Delete Form' : 'Publish Form'}
        message={
          confirmAction?.type === 'delete'
            ? 'Are you sure you want to delete this form? This action cannot be undone.'
            : 'Publish this form? Once published, users can submit for this quarter.'
        }
        confirmText={confirmAction?.type === 'delete' ? 'Delete' : 'Publish'}
        variant={confirmAction?.type === 'delete' ? 'danger' : 'info'}
        isLoading={confirmLoading}
      />
    </div>
  )
}

export default FormManagement
