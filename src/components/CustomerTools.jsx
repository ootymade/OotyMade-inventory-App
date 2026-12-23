import { useState } from 'react'
import { useTeamMember } from '../context/TeamMemberContext.jsx'
import { from, get, rpc } from '../db/ops.js'
import { useAction, useLoad } from './blocks.jsx'
import { Button, Field, Input, Select, Sheet, Textarea } from './ui.jsx'
import { todayIST } from '../lib/format.js'

export const OUTCOMES = [
  { value: 'reached', label: 'Reached' }, { value: 'no_answer', label: 'No answer' }, { value: 'promised_reorder', label: 'Promised reorder' },
  { value: 'complaint', label: 'Complaint' }, { value: 'not_interested', label: 'Not interested' },
]
export const useMembers = () => useLoad(['members'], () => rpc('list_members'), { staleTime: 300000 })

export const fillTemplate = (body, vars) => body
  .replace(/\{(\w+)\}/g, (_, k) => vars?.[k] || (k === 'name' ? 'there' : ''))
  .replace(/Tracking number:\s*\.?\s*$/m, '').replace(/ {2,}/g, ' ').trim()

// Opens WhatsApp with the message filled in. A person still presses send.
export function WhatsAppSheet({ open, onClose, phoneKey, vars }) {
  const templates = useLoad(['templates'], () => get(from('message_templates').select('*').eq('active', true).order('name')), { enabled: open })
  const [picked, setPicked] = useState('')
  const [text, setText] = useState('')
  const pick = (id) => { setPicked(id); const t = templates.data?.find((x) => x.id === id); setText(t ? fillTemplate(t.body, vars) : '') }
  const send = () => {
    window.open(`https://wa.me/91${phoneKey}?text=${encodeURIComponent(text)}`, '_blank', 'noopener')
    rpc('log_message', { p_phone: phoneKey, p_label: vars?.order || '', p_template: templates.data?.find((x) => x.id === picked)?.name || 'Own words' }).catch(() => {})
    onClose()
  }
  return (
    <Sheet open={open} onClose={onClose} title="WhatsApp message">
      <div className="space-y-4">
        <Field label="Template"><Select value={picked} onChange={(e) => pick(e.target.value)}><option value="">Write your own</option>{(templates.data || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
        <Field label="Message" hint="WhatsApp opens with this text. Nothing is sent until you press send there."><Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <Button className="w-full" onClick={send} disabled={!text.trim()}>Open WhatsApp</Button>
      </div>
    </Sheet>
  )
}

export function FollowUpForm({ open, onClose, base = {}, task }) {
  const { member, can } = useTeamMember()
  const members = useMembers()
  const [f, setF] = useState({})
  const v = { title: task?.title || '', due: task?.due_date || todayIST(1), who: task ? task.assigned_to || '' : member.id, phone: base.phone || '', name: base.name || '', ...f }
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const save = useAction(() => rpc('save_followup', {
    p_id: task?.id || null, p_title: v.title, p_due: v.due, p_assigned_to: v.who || null, p_phone: v.phone, p_name: v.name,
    p_shopify_order_id: base.shopifyOrderId || null, p_invoice_id: base.invoiceId || null, p_label: base.label || '',
  }), { done: 'Follow-up saved', onDone: () => { setF({}); onClose() } })
  return (
    <Sheet open={open} onClose={onClose} title={task ? 'Edit follow-up' : 'New follow-up'}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Field label="What to do"><Input required value={v.title} onChange={set('title')} placeholder="Call about the gift boxes" /></Field>
        {!task && !base.label && <div className="grid grid-cols-2 gap-3"><Field label="Customer"><Input value={v.name} onChange={set('name')} /></Field><Field label="Phone"><Input inputMode="tel" value={v.phone} onChange={set('phone')} /></Field></div>}
        <Field label="Due"><Input type="date" required value={v.due} onChange={set('due')} /></Field>
        {can('customers.all') && <Field label="Who"><Select value={v.who} onChange={set('who')}><option value="">Not assigned</option>{(members.data || []).filter((m) => m.active && m.access_role !== 'operations').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>}
        <Button type="submit" className="w-full" disabled={save.isPending}>Save</Button>
      </form>
    </Sheet>
  )
}
