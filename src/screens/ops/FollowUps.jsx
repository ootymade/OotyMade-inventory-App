import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { from, get, rpc } from '../../db/ops.js'
import { useAction, useLoad, Loaded, TextLink } from '../../components/blocks.jsx'
import { FollowUpForm, OUTCOMES, WhatsAppSheet, useMembers } from '../../components/CustomerTools.jsx'
import { Badge, Button, Card, Field, Input, PageHeader, SegmentedControl, Textarea } from '../../components/ui.jsx'
import { fmtDate, todayIST } from '../../lib/format.js'

const TABS = [{ value: 'due', label: 'Due' }, { value: 'later', label: 'Later' }, { value: 'done', label: 'Done' }]

export function FollowUps() {
  const { member, can } = useTeamMember()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') || 'due'
  const [closing, setClosing] = useState(null) // { task, note }
  const [wa, setWa] = useState(null)
  const [form, setForm] = useState(null)
  const members = useMembers()
  const today = todayIST()
  const query = useLoad(['followups', tab], () => {
    let q = from('followup_tasks').select('*').limit(200)
    q = tab === 'done' ? q.eq('status', 'done').order('closed_at', { ascending: false }) : q.eq('status', 'open').order('due_date')
    if (tab === 'due') q = q.lte('due_date', today)
    if (tab === 'later') q = q.gt('due_date', today)
    return get(q)
  }, { tables: ['followup_tasks'] })
  const close = useAction(({ task, outcome, note }) => rpc('close_followup', { p_id: task.id, p_outcome: outcome, p_note: note || '' }), { done: (r) => (r === 'reopened' ? 'No answer. It comes back tomorrow.' : 'Follow-up closed'), onDone: () => setClosing(null) })
  const who = (id) => members.data?.find((m) => m.id === id)?.name || 'Not assigned'

  return (
    <div>
      <PageHeader title={member.accessRole === 'sales' ? 'My tasks' : 'Follow-ups'} right={<Button size="sm" onClick={() => setForm({})}>New</Button>} />
      <div className="space-y-3 px-5 py-2">
        <SegmentedControl options={TABS} value={tab} onChange={(v) => setParams({ tab: v }, { replace: true })} />
        <Loaded query={query} empty={{ title: tab === 'due' ? 'Nothing due today' : 'Nothing here', subtitle: 'Add a follow-up from an order, a customer, or the New button.' }}>{(rows) => rows.map((t) => (
          <Card key={t.id} className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0"><p className="font-semibold text-slate-900">{t.title}</p>
                <p className="text-sm text-slate-700">{t.phone_key ? <Link className={TextLink} to={`/customers/${t.phone_key}`}>{t.customer_name || t.phone_key}</Link> : t.customer_name}{t.order_label && <> · {t.shopify_order_id || t.invoice_id ? <Link className={TextLink} to={t.shopify_order_id ? `/shopify-orders/${t.shopify_order_id}` : `/direct-orders/${t.invoice_id}`}>{t.order_label}</Link> : t.order_label}</>}</p>
                <p className="text-xs text-slate-500">{who(t.assigned_to)}{t.attempts > 0 && ` · tried ${t.attempts} time${t.attempts === 1 ? '' : 's'}`}</p></div>
              {t.status === 'done' ? <Badge tone="ok">{OUTCOMES.find((o) => o.value === t.outcome)?.label}</Badge> : <Badge tone={t.due_date < today ? 'danger' : 'slate'}>{t.due_date < today ? 'Overdue, ' : ''}{fmtDate(t.due_date)}</Badge>}
            </div>
            {t.note && <p className="whitespace-pre-wrap text-sm text-slate-700">{t.note}</p>}
            {t.status === 'open' && (closing?.task.id === t.id ? (
              <div className="space-y-3 border-t border-slate-100 pt-3">
                <Field label="Note (optional)"><Textarea rows={2} value={closing.note} onChange={(e) => setClosing({ ...closing, note: e.target.value })} /></Field>
                <p className="text-sm font-semibold text-slate-700">How did it go?</p>
                <div className="flex flex-wrap gap-2">{OUTCOMES.map((o) => <Button key={o.value} size="sm" variant="outline" disabled={close.isPending} onClick={() => close.mutate({ ...closing, outcome: o.value })}>{o.label}</Button>)}</div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {t.phone_key && <><Button size="sm" onClick={() => setWa(t)}>WhatsApp</Button><Button size="sm" variant="outline" as="a" href={`tel:+91${t.phone_key}`}>Call</Button></>}
                <Button size="sm" variant="outline" onClick={() => setClosing({ task: t, note: '' })}>Record outcome</Button>
                {can('customers.all') && <Button size="sm" variant="ghost" onClick={() => setForm({ task: t })}>Edit</Button>}
              </div>
            ))}
          </Card>
        ))}</Loaded>
      </div>
      <WhatsAppSheet key={wa?.id} open={Boolean(wa)} onClose={() => setWa(null)} phoneKey={wa?.phone_key} vars={{ name: wa?.customer_name, order: wa?.order_label }} />
      <FollowUpForm key={form?.task?.id || 'new'} open={Boolean(form)} onClose={() => setForm(null)} task={form?.task} />
    </div>
  )
}

export function Templates() {
  const [edit, setEdit] = useState(null)
  const query = useLoad(['templates-all'], () => get(from('message_templates').select('*').order('name')))
  const save = useAction((t) => {
    const row = { name: t.name.trim(), body: t.body.trim(), active: t.active, updated_at: new Date().toISOString() }
    return get(t.id ? from('message_templates').update(row).eq('id', t.id) : from('message_templates').insert(row))
  }, { done: 'Template saved', onDone: () => setEdit(null) })
  return (
    <div>
      <PageHeader back title="WhatsApp templates" right={<Button size="sm" onClick={() => setEdit({ name: '', body: '', active: true })}>New</Button>} />
      <div className="space-y-3 px-5 py-2">
        <p className="text-sm text-slate-600">These words are filled in for you: {'{name} {order} {courier} {awb} {link}'}</p>
        {edit && <Card><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(edit) }}>
          <Field label="Name"><Input required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Message"><Textarea required rows={5} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field>
          <label className="tap flex items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5 accent-brand-600" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />In use</label>
          <div className="flex gap-2"><Button type="submit" disabled={save.isPending}>Save</Button><Button variant="outline" type="button" onClick={() => setEdit(null)}>Cancel</Button></div>
        </form></Card>}
        <Loaded query={query} empty={{ title: 'No templates' }}>{(rows) => rows.map((t) => <Card key={t.id}><div className="flex items-start justify-between gap-3"><div><p className="font-semibold">{t.name} {!t.active && <Badge>Not in use</Badge>}</p><p className="mt-1 text-sm text-slate-700">{t.body}</p></div><Button size="sm" variant="outline" onClick={() => setEdit(t)}>Edit</Button></div></Card>)}</Loaded>
      </div>
    </div>
  )
}
