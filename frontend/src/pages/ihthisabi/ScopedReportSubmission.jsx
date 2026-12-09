import React, { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, MessageSquare } from 'lucide-react'
import toast from 'react-hot-toast'
import { api } from '../../utils/ihthisabi/api'
import DynamicFormRenderer from '../../components/reportRenderer/DynamicFormRenderer'
import { REPORT_SCOPES } from '../../utils/ihthisabi/reportScopes'

const ROLE_LABEL = { rukn: 'Rukn', unitAdmin: 'Unit Admin', mekhalaNazim: 'Mekhala Nazim' }

// One report submission for a district or unit admin: the submitter, their
// answers and the admin's reply. Read-only — replying stays with the admin.
const ScopedReportSubmission = ({ scope }) => {
  const cfg = REPORT_SCOPES[scope]
  const { submissionId } = useParams()
  const navigate = useNavigate()
  const [submission, setSubmission] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    api.get(`${cfg.api}/${submissionId}`)
      .then((res) => { if (!cancelled) setSubmission(res.data.data) })
      .catch((err) => {
        if (cancelled) return
        setSubmission(null)
        if (err.response?.status !== 404) toast.error(err.response?.data?.message || 'Failed to load submission')
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [cfg.api, submissionId])

  // Back to the filtered list it was opened from; a direct link or refresh has
  // no history in the app, so go to the report's submissions instead.
  const goBack = () => {
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1)
    else navigate(submission?.report?._id ? cfg.report(submission.report._id) : cfg.list)
  }

  const person = submission?.submittedBy || {}
  const reportPages = submission?.report?.pages || []
  const usesFormData = reportPages.length > 0 && submission?.formData && Object.keys(submission.formData).length > 0
  const answers = submission?.answers || []
  const location = submission?.submittedRole === 'rukn'
    ? [person.unit, person.area, person.district]
    : [person.area, person.district]
  const scopeLine = [person.ruknId, location.filter(Boolean).join(', ')].filter(Boolean).join(' · ')
  const heading = submission?.submittedRole === 'unitAdmin'
    ? person.unit || person.name || 'Unknown unit'
    : person.name || person.ruknId || 'Unknown'

  return (
    <div className="ih-screen bg-gray-50">
      <div className="ih-page-shell max-w-3xl">
        <button onClick={goBack}
          className="mb-2 inline-flex items-center gap-1.5 py-2 text-xs font-medium text-gray-500 transition-colors hover:text-gray-900 sm:text-sm">
          <ArrowLeft className="w-4 h-4" /> Back
        </button>

        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
          </div>
        ) : !submission ? (
          <div className="ih-surface px-4 py-12 text-center">
            <p className="text-sm text-gray-500">Submission not found</p>
          </div>
        ) : (
          <>
            <div className="ih-surface p-4 sm:p-6 mb-3">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-gray-400 [overflow-wrap:anywhere]">
                {submission.report?.title || 'Report'}
              </p>
              <div className="flex items-start gap-3">
                <span className="ih-avatar bg-primary/10 text-primary">
                  {heading.charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <h1 className="text-sm font-bold text-gray-900 [overflow-wrap:anywhere] sm:text-base">{heading}</h1>
                  {submission.submittedRole === 'unitAdmin' && person.name && (
                    <p className="ih-list-meta mt-0.5">{person.name}</p>
                  )}
                  {scopeLine && <p className="ih-list-meta mt-0.5 [overflow-wrap:anywhere]">{scopeLine}</p>}
                  <p className="ih-list-meta mt-0.5">
                    {submission.submittedAt ? new Date(submission.submittedAt).toLocaleString() : '-'}
                  </p>
                </div>
                <span className="ih-chip bg-gray-100 text-gray-600">
                  {ROLE_LABEL[submission.submittedRole] || submission.submittedRole}
                </span>
              </div>
            </div>

            <div className="ih-surface mb-3">
              <div className="px-4 pt-4 sm:px-6 sm:pt-6">
                <h2 className="text-sm font-semibold text-gray-900 sm:text-base">Answers</h2>
              </div>
              {usesFormData ? (
                <DynamicFormRenderer
                  report={{ ...submission.report, pages: reportPages }}
                  initialData={submission.formData}
                  disabled
                  onSubmit={() => {}}
                />
              ) : (
                <div className="px-4 pb-4 sm:px-6 sm:pb-6">
                  {answers.length === 0 ? (
                    <p className="text-sm text-gray-400">No answers recorded.</p>
                  ) : (
                    <div className="ih-list">
                      {answers.map((a, idx) => (
                        <div key={idx} className="py-3 first:pt-0 last:pb-0">
                          {a.partName && <p className="ih-list-meta">{a.partName}</p>}
                          <p className="text-[13px] font-medium text-gray-900 sm:text-sm">{a.questionText}</p>
                          <p className="mt-0.5 text-[13px] text-gray-600 sm:text-sm">
                            {Array.isArray(a.value) ? a.value.join(', ') : String(a.value ?? '') || '—'}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="ih-surface p-4 sm:p-6">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-gray-900 mb-2 sm:text-base">
                <MessageSquare className="w-4 h-4 text-primary" /> Admin Reply
              </h2>
              {submission.reply ? (
                <>
                  <p className="whitespace-pre-wrap text-[13px] text-gray-700 [overflow-wrap:anywhere] sm:text-sm">{submission.reply.message}</p>
                  {submission.reply.repliedAt && (
                    <p className="ih-list-meta mt-1.5">Replied {new Date(submission.reply.repliedAt).toLocaleString()}</p>
                  )}
                </>
              ) : (
                <p className="text-[13px] text-gray-400 sm:text-sm">The admin hasn't replied yet.</p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export default ScopedReportSubmission
