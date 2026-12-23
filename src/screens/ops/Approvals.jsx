import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { from, get, rpc } from '../../db/ops.js'
import { useAction, useLoad, Loaded, TextLink } from '../../components/blocks.jsx'
import { Badge, Button, Card, Input, PageHeader, SegmentedControl } from '../../components/ui.jsx'
import { fmtDateTime, inr } from '../../lib/format.js'

const KIND = { stock_adjust: 'Stock change', count: 'Stock count', cancel_order: 'Cancellation', credit_note: 'Credit note', return_inspection: 'Return inspection' }
const EFFECT = {
  stock_adjust: 'Approving changes the stock now.', count: 'Approving applies the counted differences to stock.', cancel_order: 'Approving marks the order cancelled here. A confirmed direct order returns its stock. Cancel and refund in Shopify yourself.',
  credit_note: 'Approving creates a numbered credit note for a direct order. The refund itself is made outside this app.', return_inspection: 'Approving adds only the restocked items back to stock.',
}
export default function Approvals() {
  const { member, can } = useTeamMember()
  const [tab, setTab] = useState('pending')
  const [notes, setNotes] = useState({})
  const query = useLoad(['approvals', tab], () => { const q = from('approvals').select('*').limit(100); return get(tab === 'pending' ? q.eq('status', 'pending').order('created_at') : q.neq('status', 'pending').order('decided_at', { ascending: false })) }, { tables: ['approvals'] })
  const decide = useAction(({ id, yes }) => rpc('decide_approval', { p_id: id, p_approve: yes, p_note: notes[id] || '' }), { done: (_, v) => (v.yes ? 'Approved' : 'Rejected') })
  return (
    <div>
      <PageHeader title="Approvals" />
      <div className="space-y-3 px-4 py-2">
        <SegmentedControl options={[{ value: 'pending', label: 'Waiting' }, { value: 'done', label: 'Decided' }]} value={tab} onChange={setTab} />
        <Loaded query={query} empty={{ title: tab === 'pending' ? 'Nothing waiting' : 'Nothing decided yet' }}>{(rows) => rows.map((a) => {
          const admin = can('approvals.admin')
          const allowed = admin || (!a.admin_only && a.requested_by !== member.id)
          return (
            <Card key={a.id} className="space-y-3">
              <div className="flex items-start justify-between gap-2"><div><p className="text-xs text-slate-500">{KIND[a.kind]}</p><p className="font-semibold text-slate-900">{a.title}</p></div>{a.payload.amount && <span className="font-semibold">{inr(a.payload.amount)}</span>}{a.status !== 'pending' && <Badge tone={a.status === 'approved' ? 'ok' : 'danger'}>{a.status}</Badge>}</div>
              {a.reason && <p className="text-sm text-slate-800">{a.reason}</p>}
              <p className="text-xs text-slate-500">Asked by {a.requested_by_name}, {fmtDateTime(a.created_at)}{a.decided_by_name && `. Decided by ${a.decided_by_name}, ${fmtDateTime(a.decided_at)}`}{a.decision_note && `: ${a.decision_note}`}</p>
              {a.payload.returnId && <Link className={`text-sm ${TextLink}`} to={`/returns/${a.payload.returnId}`}>See the return and photos</Link>}
              {a.payload.sessionId && <Link className={`text-sm ${TextLink}`} to={`/counts/${a.payload.sessionId}`}>See the count</Link>}
              {a.status === 'pending' && (allowed ? <><p className="text-sm text-slate-600">{EFFECT[a.kind]}</p><Input aria-label="Note" placeholder="Note (optional)" value={notes[a.id] || ''} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} /><div className="grid grid-cols-2 gap-3"><Button variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ id: a.id, yes: false })}>Reject</Button><Button disabled={decide.isPending} onClick={() => decide.mutate({ id: a.id, yes: true })}>Approve</Button></div></> : <p className="text-sm text-slate-600">{a.admin_only ? 'An owner or admin decides this.' : 'Someone else has to decide your own request.'}</p>)}
            </Card>
          )
        })}</Loaded>
      </div>
    </div>
  )
}
