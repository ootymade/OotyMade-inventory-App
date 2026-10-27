import { useCallback, useEffect, useState } from 'react'
import {
  listNotices,
  createNotice,
  setNoticePinned,
  editNotice,
  hideNotice,
  unhideNotice,
  markNoticeSeen,
  listNoticeSeenBy,
  describeTeamBoardError,
  isTeamBoardNotSetUp,
  TEAM_BOARD_NOT_SET_UP,
} from '../../db/storage.js'
import { useRealtimeRefresh } from '../../db/useRealtimeRefresh.js'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { PageHeader, Card, Button, Input, Textarea, Spinner, EmptyState, Badge, InlineNotice } from '../../components/ui.jsx'
import { PinIcon } from '../../components/icons.jsx'

const REALTIME_TABLES = ['team_notices', 'team_notice_seen']

function formatDate(iso) {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function SeenBy({ noticeId, open }) {
  const [seenBy, setSeenBy] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setError('')
    listNoticeSeenBy(noticeId)
      .then(setSeenBy)
      .catch((err) => setError(describeTeamBoardError(err, 'load who has seen this')))
  }, [open, noticeId])

  if (!open) return null
  if (error) return <p className="mt-2 break-words text-xs text-danger-600">{error}</p>
  if (seenBy === null) return <Spinner className="mt-2 h-4 w-4 text-brand-600" />
  if (seenBy.length === 0) return <p className="mt-2 text-xs text-slate-400">No one has seen this yet</p>
  return <p className="mt-2 text-xs text-slate-400">Seen by {seenBy.map((s) => s.name).join(', ')}</p>
}

export default function TeamNoticeBoard() {
  const { member } = useTeamMember()
  const { push } = useToast()
  const [notices, setNotices] = useState(null)
  // 'loading' | 'ready' | 'not_setup' (tables missing) | 'error' (anything else)
  const [status, setStatus] = useState('loading')
  const [loadError, setLoadError] = useState('')
  const [seenError, setSeenError] = useState('')
  const [body, setBody] = useState('')
  const [posting, setPosting] = useState(false)
  const [expanded, setExpanded] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [editBody, setEditBody] = useState('')
  const [hidingId, setHidingId] = useState(null)
  const [hideReason, setHideReason] = useState('')

  // A failed load is always shown (never turned into an empty board). If the
  // Stage A tables haven't been created, status is 'not_setup'; any other
  // failure is 'error' with the real message. A reload that fails keeps the
  // notices already on screen instead of wiping them.
  const load = useCallback(async () => {
    try {
      const list = await listNotices()
      setNotices(list)
      setStatus('ready')
      setLoadError('')
      if (member?.id) {
        const results = await Promise.allSettled(list.map((n) => markNoticeSeen(n.id, member.id)))
        const failed = results.find((r) => r.status === 'rejected')
        setSeenError(failed ? describeTeamBoardError(failed.reason, "record that you've seen these notices") : '')
      }
    } catch (err) {
      setStatus(isTeamBoardNotSetUp(err) ? 'not_setup' : 'error')
      // not_setup shows the raw database message under the fixed headline
      setLoadError(isTeamBoardNotSetUp(err) ? err.message : describeTeamBoardError(err, 'load the Team Board'))
      if (isTeamBoardNotSetUp(err)) setNotices([])
    }
  }, [member?.id])

  useEffect(() => {
    load()
  }, [load])

  useRealtimeRefresh(REALTIME_TABLES, load)

  const post = async () => {
    if (!body.trim()) {
      push('Write something to post', { tone: 'error' })
      return
    }
    if (!member?.id) {
      push('Your sign-in is not linked to a team member, so you cannot post.', { tone: 'error' })
      return
    }
    setPosting(true)
    try {
      await createNotice(body, member)
      setBody('')
      push('Posted', { tone: 'success' })
      load()
    } catch (err) {
      // The text stays in the box so nothing typed is lost.
      push(describeTeamBoardError(err, 'post the notice'), { tone: 'error' })
    } finally {
      setPosting(false)
    }
  }

  const togglePin = async (notice) => {
    try {
      await setNoticePinned(notice.id, !notice.pinned)
      load()
    } catch (err) {
      push(describeTeamBoardError(err, notice.pinned ? 'unpin the notice' : 'pin the notice'), { tone: 'error' })
    }
  }

  const startEdit = (notice) => {
    setEditingId(notice.id)
    setEditBody(notice.body)
  }

  const saveEdit = async () => {
    try {
      await editNotice(editingId, editBody)
      setEditingId(null)
      push('Updated', { tone: 'success' })
      load()
    } catch (err) {
      push(describeTeamBoardError(err, 'edit the notice'), { tone: 'error' })
    }
  }

  const startHide = (notice) => {
    setHidingId(notice.id)
    setHideReason('')
  }

  const confirmHide = async () => {
    if (!hideReason.trim()) {
      push('A reason is required to hide a post', { tone: 'error' })
      return
    }
    try {
      await hideNotice(hidingId, hideReason)
      setHidingId(null)
      push('Hidden', { tone: 'success' })
      load()
    } catch (err) {
      push(describeTeamBoardError(err, 'hide the notice'), { tone: 'error' })
    }
  }

  const unhide = async (notice) => {
    try {
      await unhideNotice(notice.id)
      push('Unhidden', { tone: 'success' })
      load()
    } catch (err) {
      push(describeTeamBoardError(err, 'unhide the notice'), { tone: 'error' })
    }
  }

  return (
    <div className="space-y-4 px-4 pb-8 pt-4">
      <PageHeader title="Team Board" back />

      {status === 'not_setup' && (
        <InlineNotice tone="warn" title={TEAM_BOARD_NOT_SET_UP}>
          <p>
            {member?.isAdmin
              ? 'The Team Board tables have not been created in the database yet, so posting will fail until the setup SQL is applied.'
              : 'Announcements and notes will work once an admin has set it up.'}
          </p>
          <p className="text-xs opacity-80">{loadError}</p>
        </InlineNotice>
      )}

      {status === 'error' && (
        <InlineNotice
          tone="danger"
          title="Could not load the Team Board"
          action={
            <Button size="sm" variant="outline" onClick={load}>
              Try again
            </Button>
          }
        >
          {loadError}
        </InlineNotice>
      )}

      {seenError && (
        <InlineNotice tone="warn" title="Your seen status was not saved">
          {seenError}
        </InlineNotice>
      )}

      {member?.isAdmin && (
        <Card className="space-y-2">
          <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Post an announcement..." />
          <p className="text-xs text-slate-400">Don't paste customer phone numbers or addresses here.</p>
          <Button size="sm" onClick={post} disabled={posting}>
            {posting ? <Spinner className="h-4 w-4" /> : 'Post'}
          </Button>
        </Card>
      )}

      {status === 'loading' ? (
        <Spinner className="h-5 w-5 text-brand-600" />
      ) : notices === null || status === 'not_setup' || (status === 'error' && notices.length === 0) ? null : notices.length === 0 ? (
        <EmptyState
          title="No announcements yet"
          subtitle="Nothing posted so far. This board is announcements only — chat and file uploads aren't available here yet."
        />
      ) : (
        <div className="space-y-3">
          {notices.map((n) => (
            <Card key={n.id} className={`space-y-1 ${n.hiddenAt ? 'bg-slate-50 ring-1 ring-slate-200' : ''}`}>
              {n.hiddenAt && (
                <Badge tone="slate" className="mb-1">
                  Hidden{n.hiddenReason ? `: ${n.hiddenReason}` : ''}
                </Badge>
              )}

              {editingId === n.id ? (
                <div className="space-y-2">
                  <Textarea rows={3} value={editBody} onChange={(e) => setEditBody(e.target.value)} />
                  <div className="flex gap-2">
                    <Button size="sm" onClick={saveEdit}>
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-start justify-between gap-2">
                  <p className="whitespace-pre-wrap text-sm text-slate-800">{n.body}</p>
                  {n.pinned && (
                    <Badge tone="brand">
                      <PinIcon className="h-3 w-3" />
                    </Badge>
                  )}
                </div>
              )}

              <p className="text-xs text-slate-400">
                {formatDate(n.createdAt)}
                {n.editedAt && ' · edited'}
              </p>

              {hidingId === n.id ? (
                <div className="space-y-2 pt-1">
                  <Input value={hideReason} onChange={(e) => setHideReason(e.target.value)} placeholder="Reason for hiding..." />
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={confirmHide}>
                      Confirm hide
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setHidingId(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {member?.isAdmin && editingId !== n.id && (
                    <>
                      <button className="text-xs font-semibold text-brand-600" onClick={() => togglePin(n)}>
                        {n.pinned ? 'Unpin' : 'Pin'}
                      </button>
                      <button className="text-xs font-semibold text-brand-600" onClick={() => startEdit(n)}>
                        Edit
                      </button>
                      {n.hiddenAt ? (
                        <button className="text-xs font-semibold text-slate-500" onClick={() => unhide(n)}>
                          Unhide
                        </button>
                      ) : (
                        <button className="text-xs font-semibold text-danger-600" onClick={() => startHide(n)}>
                          Hide
                        </button>
                      )}
                    </>
                  )}
                  <button
                    className="text-xs font-semibold text-slate-400"
                    onClick={() => setExpanded(expanded === n.id ? null : n.id)}
                  >
                    {expanded === n.id ? 'Hide seen by' : 'Seen by'}
                  </button>
                </div>
              )}
              <SeenBy noticeId={n.id} open={expanded === n.id} />
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
