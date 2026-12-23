import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTeamMember } from '../context/TeamMemberContext.jsx'
import { from, get, rpc } from '../db/ops.js'
import { useAction, useLoad, Section, TextLink } from './blocks.jsx'
import { Badge, Button, Card, Field, Sheet, Textarea } from './ui.jsx'
import { fmtDateTime } from '../lib/format.js'
import { FollowUpForm, WhatsAppSheet } from './CustomerTools.jsx'

const KINDS = {
  hold: { label: 'Put on hold', title: 'Put this order on hold', help: 'It cannot be packed or dispatched until the hold is removed.' },
  address_change: { label: 'Address change', title: 'Ask for an address change', help: 'Write the full new address. Change it in Shopify too if this is a Shopify order.' },
  payment_cleared: { label: 'Mark payment cleared', title: 'Mark the payment as cleared', help: 'Say how you checked it, for example the bank reference.' },
  cancel: { label: 'Request cancellation', title: 'Request a cancellation', help: 'An owner or admin decides. Refunds are still made in Shopify or the marketplace.' },
}
const NAMES = { hold: 'On hold', address_change: 'Address change', cancel: 'Cancellation', payment_cleared: 'Payment cleared' }
const STATE = { open: 'open', approved: 'approved', rejected: 'rejected', closed: 'closed' }

// Shown on both order screens once the operations SQL is applied: requests and
// holds, links to the next step, and the full timeline.
export default function OrderOps({ shopifyOrderId = null, invoiceId = null, order, onChange }) {
  const { member, can } = useTeamMember()
  const [asking, setAsking] = useState(null)
  const [sheet, setSheet] = useState('')
  const [reason, setReason] = useState('')
  const col = shopifyOrderId ? 'shopify_order_id' : 'invoice_id'
  const id = shopifyOrderId || invoiceId
  const enabled = member.opsLevel >= 3
  const events = useLoad(['order-events', id], () => get(from('order_events').select('*').eq(col, id).order('at', { ascending: false }).limit(200)), { enabled })
  const requests = useLoad(['order-requests', id], () => get(from('order_requests').select('*').eq(col, id).order('created_at', { ascending: false })), { enabled, tables: ['order_requests'] })
  const returns = useLoad(['order-returns', id], () => get(from('returns').select('id, status, reason').eq(col, id)), { enabled: enabled && can('returns.handle') })
  const ask = useAction(() => rpc('request_on_order', { p_shopify_order_id: shopifyOrderId, p_invoice_id: invoiceId, p_kind: asking, p_reason: reason }), {
    done: () => (asking === 'cancel' ? 'Sent for approval' : 'Saved'), onDone: () => { setAsking(null); setReason(''); onChange?.() },
  })
  const close = useAction((rid) => rpc('close_order_request', { p_request_id: rid }), { done: 'Closed', onDone: () => onChange?.() })
  if (!enabled) return null

  const live = (requests.data || []).filter((r) => r.status === 'open' || r.kind === 'cancel')
  const available = Object.keys(KINDS).filter((k) => {
    if (live.some((r) => r.kind === k && r.status === 'open')) return false
    if (k === 'payment_cleared') return shopifyOrderId && order.paymentLabel === 'Not captured' && !(requests.data || []).some((r) => r.kind === k)
    if (order.done) return false
    return true
  })
  const params = new URLSearchParams(shopifyOrderId ? { order: shopifyOrderId } : { invoice: invoiceId })

  return (
    <>
      {live.map((r) => (
        <Card key={r.id} className="border-warn-500 bg-warn-50">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 text-sm"><p className="font-semibold text-warn-700">{NAMES[r.kind]} ({STATE[r.status]})</p><p className="mt-0.5 break-words text-slate-800">{r.reason}</p><p className="mt-0.5 text-xs text-slate-600">{r.created_by_name}, {fmtDateTime(r.created_at)}</p></div>
            {r.status === 'open' && r.kind !== 'cancel' && can('orders.manage') && <Button size="sm" variant="outline" onClick={() => close.mutate(r.id)} disabled={close.isPending}>{r.kind === 'hold' ? 'Remove hold' : 'Done'}</Button>}
          </div>
        </Card>
      ))}
      <Section title="Actions">
        <div className="flex flex-wrap gap-2">
          {can('orders.pack') && order.toPack && <Button as={Link} to={`/pack/${shopifyOrderId ? 'shopify' : 'direct'}/${id}`} size="sm">Pack this order</Button>}
          {can('orders.pack') && !order.draft && <Button as={Link} to={`/labels?ids=${id}`} size="sm" variant="outline">Print label</Button>}
          {can('customers.view') && order.phoneKey && <Button size="sm" variant="outline" onClick={() => setSheet('whatsapp')}>WhatsApp</Button>}
          {can('customers.view') && <Button size="sm" variant="outline" onClick={() => setSheet('followup')}>Add follow-up</Button>}
          {can('customers.view') && order.phoneKey && <Button as={Link} to={`/customers/${order.phoneKey}`} size="sm" variant="outline">Customer</Button>}
          {can('returns.handle') && order.shipped && <Button as={Link} to={`/returns/new?${params}`} size="sm" variant="outline">Open a return</Button>}
          {can('orders.manage') && !order.draft && available.map((k) => <Button key={k} size="sm" variant="outline" onClick={() => { setAsking(k); setReason('') }}>{KINDS[k].label}</Button>)}
        </div>
        {returns.data?.length > 0 && <p className="mt-2 text-sm">{returns.data.map((r) => <Link key={r.id} to={`/returns/${r.id}`} className={`mr-3 ${TextLink}`}>Return: {r.reason} ({r.status})</Link>)}</p>}
      </Section>

      <Section title="Timeline">
        <Card className="!p-0">
          {events.data?.length ? (
            <ol className="divide-y divide-slate-100">{events.data.map((e) => (
              <li key={e.id} className="flex gap-3 px-4 py-3 text-sm"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-gold" /><span className="min-w-0"><span className="font-semibold text-slate-800">{e.event}</span>{e.detail && <span className="break-words text-slate-700"> · {e.detail}</span>}<span className="block text-xs text-slate-500">{e.actor_name}, {fmtDateTime(e.at)}</span></span></li>
            ))}</ol>
          ) : <p className="px-4 py-3 text-sm text-slate-600">No changes recorded yet. The timeline starts when the app was updated.</p>}
        </Card>
      </Section>

      <Sheet open={Boolean(asking)} onClose={() => setAsking(null)} title={KINDS[asking]?.title}>
        <form onSubmit={(e) => { e.preventDefault(); ask.mutate() }} className="space-y-4">
          <Field label={asking === 'address_change' ? 'New address' : 'Reason'} hint={KINDS[asking]?.help}><Textarea rows={3} required value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <Button type="submit" className="w-full" disabled={ask.isPending || !reason.trim()}>Save</Button>
        </form>
      </Sheet>
      <WhatsAppSheet open={sheet === 'whatsapp'} onClose={() => setSheet('')} phoneKey={order.phoneKey} vars={order.vars} />
      <FollowUpForm open={sheet === 'followup'} onClose={() => setSheet('')} base={{ phone: order.phoneKey, name: order.vars.name, shopifyOrderId, invoiceId, label: order.vars.order }} />
    </>
  )
}

export const PaymentBadge = ({ label }) => (label && label !== 'Paid' ? <Badge tone="warn">{label}</Badge> : label ? <Badge tone="ok">Paid</Badge> : null)
