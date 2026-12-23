import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { keepPreviousData } from '@tanstack/react-query'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { from, get, rpc } from '../../db/ops.js'
import { useAction, useLoad, Loaded, DataTable, Section, Stat, TextLink } from '../../components/blocks.jsx'
import { FollowUpForm, OUTCOMES, WhatsAppSheet, useMembers } from '../../components/CustomerTools.jsx'
import { Badge, Button, Card, Field, Input, PageHeader, SearchBox, Select, StatusBadge, Textarea } from '../../components/ui.jsx'
import { fmtDate, fmtDateTime, inr, num } from '../../lib/format.js'
import { orderLink } from './Orders.jsx'

const TAGS = ['gifting', 'repeat', 'tourist', 'bulk']

export function CustomerList() {
  const { can } = useTeamMember()
  const [params, setParams] = useSearchParams()
  const q = params.get('q') || ''
  const [text, setText] = useState(q)
  const search = (v) => setParams(v ? { q: v } : {}, { replace: true })
  useEffect(() => { const t = setTimeout(() => { if (text !== q) search(text) }, 300); return () => clearTimeout(t) }) // eslint-disable-line react-hooks/exhaustive-deps
  const query = useLoad(['customers', q], () => rpc('list_customers', { p_search: q }), { placeholderData: keepPreviousData })
  const all = can('customers.all')
  return (
    <div>
      <PageHeader title="Customers" subtitle={all ? undefined : 'Customers assigned to you'} />
      <div className="space-y-3 px-5 py-2">
        <SearchBox aria-label="Search customers" placeholder="Name, phone or tag" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex flex-wrap gap-2">{TAGS.map((t) => <Button key={t} size="sm" variant={q === t ? 'primary' : 'outline'} onClick={() => { const v = q === t ? '' : t; setText(v); search(v) }}>{t}</Button>)}</div>
        <Loaded query={query} empty={{ title: 'No customers here', subtitle: all ? 'Customers appear from their first order with a phone number.' : 'A manager can assign customers and follow-ups to you.' }}>{(rows) => (
          <DataTable caption="Customers" rows={rows} rowKey={(r) => r.phone_key} columns={[
            { key: 'name', label: 'Name', sort: (r) => r.name.toLowerCase(), render: (r) => <Link className={TextLink} to={`/customers/${r.phone_key}`}>{r.name || 'No name'}</Link> },
            { key: 'phone', label: 'Phone', render: (r) => r.phone_key },
            { key: 'tags', label: 'Tags', render: (r) => r.tags.join(', ') },
            { key: 'orders', label: 'Orders', right: true, sort: (r) => r.orders, render: (r) => num(r.orders) },
            { key: 'last', label: 'Last order', sort: (r) => r.last_order, render: (r) => fmtDate(r.last_order) },
            ...(all ? [{ key: 'value', label: 'Lifetime value', right: true, sort: (r) => Number(r.lifetime_value), render: (r) => inr(r.lifetime_value) }] : []),
          ]} card={(r) => <Link to={`/customers/${r.phone_key}`}><Card><p className="font-semibold text-slate-900">{r.name || 'No name'}{all && <span className="float-right">{inr(r.lifetime_value)}</span>}</p><p className="text-sm text-slate-600">{r.phone_key} · {num(r.orders)} order{r.orders === 1 ? '' : 's'} · last {fmtDate(r.last_order)}</p>{r.tags.length > 0 && <p className="mt-1 flex gap-1">{r.tags.map((t) => <Badge key={t}>{t}</Badge>)}</p>}</Card></Link>} />
        )}</Loaded>
      </div>
    </div>
  )
}

export function CustomerDetail() {
  const { phone } = useParams()
  const { can } = useTeamMember()
  const members = useMembers()
  const [sheet, setSheet] = useState('')
  const [edit, setEdit] = useState(null)
  const query = useLoad(['customer', phone], async () => {
    const [profile, orders, tasks, messages] = await Promise.all([
      get(from('customer_profiles').select('*').eq('phone_key', phone).maybeSingle()),
      get(from('orders_view').select('*').eq('phone_key', phone).order('created_at', { ascending: false }).limit(200)),
      get(from('followup_tasks').select('*').eq('phone_key', phone).order('created_at', { ascending: false }).limit(50)),
      get(from('message_log').select('*').eq('phone_key', phone).order('at', { ascending: false }).limit(50)),
    ])
    return { profile, orders, tasks, messages }
  }, { tables: ['followup_tasks'] })
  const save = useAction((v) => rpc('save_customer_profile', { p_phone: phone, p_name: v.name, p_tags: v.tags, p_notes: v.notes, p_consent: v.consent, p_assigned_to: v.assigned || null }), { done: 'Profile saved', onDone: () => setEdit(null) })

  return (
    <Loaded query={query}>{({ profile, orders, tasks, messages }) => {
      const name = profile?.name || orders[0]?.customer_name || 'No name'
      const v = edit || { name, tags: profile?.tags || [], notes: profile?.notes || '', consent: profile?.marketing_consent || false, assigned: profile?.assigned_to || '' }
      const counted = orders.filter((o) => o.status !== 'Cancelled')
      const good = counted.filter((o) => ['Paid', 'Not captured', 'Part refunded'].includes(o.payment) || o.channel === 'direct')
      const sum = (ch) => good.filter((o) => o.channel === ch).reduce((s, o) => s + Number(o.total || 0), 0)
      const last = orders[0]
      return (
        <div>
          <PageHeader back title={name} subtitle={phone} />
          <div className="space-y-6 px-5 py-2">
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setSheet('wa')}>WhatsApp</Button>
              <Button as="a" href={`tel:+91${phone}`} size="sm" variant="outline">Call</Button>
              <Button size="sm" variant="outline" onClick={() => setSheet('task')}>Add follow-up</Button>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Stat label="Orders" value={num(counted.length)} />
              {can('orders.value') && <Stat label="Shopify value" value={inr(sum('shopify'))} />}
              {can('orders.value') && <Stat label="Direct order value" value={inr(sum('direct'))} />}
            </div>
            <Section title="Profile">
              <Card><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(v) }}>
                <Field label="Name"><Input value={v.name} onChange={(e) => setEdit({ ...v, name: e.target.value })} /></Field>
                <fieldset><legend className="mb-1.5 text-sm font-semibold text-slate-700">Tags</legend><div className="flex flex-wrap gap-2">{TAGS.map((t) => <label key={t} className="tap flex items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm"><input type="checkbox" className="h-5 w-5 accent-brand-600" checked={v.tags.includes(t)} onChange={(e) => setEdit({ ...v, tags: e.target.checked ? [...v.tags, t] : v.tags.filter((x) => x !== t) })} />{t}</label>)}</div></fieldset>
                <Field label="Notes"><Textarea rows={3} value={v.notes} onChange={(e) => setEdit({ ...v, notes: e.target.value })} /></Field>
                <label className="tap flex items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5 accent-brand-600" checked={v.consent} onChange={(e) => setEdit({ ...v, consent: e.target.checked })} />Agreed to receive offers</label>
                {can('customers.all') && <Field label="Assigned to"><Select value={v.assigned} onChange={(e) => setEdit({ ...v, assigned: e.target.value })}><option value="">Nobody</option>{(members.data || []).filter((m) => m.active && m.access_role !== 'operations').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>}
                <Button type="submit" disabled={!edit || save.isPending}>Save profile</Button>
              </form></Card>
            </Section>
            <Section title="Orders">{orders.length ? <Card className="!p-0 divide-y divide-slate-100">{orders.map((o) => <Link key={o.id} to={orderLink(o)} className="flex items-center justify-between gap-2 px-4 py-3 text-sm hover:bg-brand-50"><span><span className="block font-semibold text-slate-800">{o.label}</span><span className="text-slate-600">{fmtDate(o.created_at)}{o.total != null && ` · ${inr(o.total)}`}</span></span><StatusBadge kind="order" value={o.status} /></Link>)}</Card> : <p className="text-sm text-slate-600">No orders.</p>}</Section>
            <Section title="Follow-ups">{tasks.length ? <Card className="!p-0 divide-y divide-slate-100">{tasks.map((t) => <div key={t.id} className="px-4 py-3 text-sm"><p className="font-semibold text-slate-800">{t.title}</p><p className="text-slate-600">{t.status === 'open' ? `Due ${fmtDate(t.due_date)}` : `${OUTCOMES.find((o) => o.value === t.outcome)?.label}, ${t.closed_by_name}, ${fmtDate(t.closed_at)}`}</p>{t.note && <p className="whitespace-pre-wrap text-slate-700">{t.note}</p>}</div>)}</Card> : <p className="text-sm text-slate-600">None yet.</p>}</Section>
            {messages.length > 0 && <Section title="WhatsApp opened"><Card className="!p-0 divide-y divide-slate-100">{messages.map((m) => <p key={m.id} className="px-4 py-3 text-sm">{m.template_name} {m.order_label} <span className="text-slate-500">{m.sent_by_name}, {fmtDateTime(m.at)}</span></p>)}</Card></Section>}
          </div>
          <WhatsAppSheet open={sheet === 'wa'} onClose={() => setSheet('')} phoneKey={phone} vars={{ name, order: last?.label, courier: last?.courier_name, awb: last?.tracking_number }} />
          <FollowUpForm open={sheet === 'task'} onClose={() => setSheet('')} base={{ phone, name }} />
        </div>
      )
    }}</Loaded>
  )
}
