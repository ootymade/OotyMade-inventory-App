import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { from, get, memberLink, rpc } from '../../db/ops.js'
import { exportCsv } from '../../lib/csv.js'
import { ROLES, roleLabel } from '../../lib/permissions.js'
import { useAction, useLoad, Loaded, Section, Stat, TextLink } from '../../components/blocks.jsx'
import { Badge, Button, Card, Field, InlineNotice, Input, PageHeader, Select, Sheet } from '../../components/ui.jsx'
import { ago, fmtDate, fmtDateTime, num, todayIST } from '../../lib/format.js'
import { useEntities } from './Invoices.jsx'

export function UsersScreen() {
  const { member } = useTeamMember()
  const { push } = useToast()
  const full = member.opsLevel >= 3
  const [link, setLink] = useState(null) // shown once, never stored
  const [adding, setAdding] = useState(null)
  const query = useLoad(['members-admin'], () => (full ? rpc('list_members') : get(from('team_members').select('id, name, title, access_role, active').order('name'))))
  const role = useAction(({ id, role: r }) => rpc('set_member_role', { p_member: id, p_role: r }), { done: 'Role changed' })
  const active = useAction(({ id, on }) => rpc('set_member_active', { p_member: id, p_active: on }), { done: (_, v) => (v.on ? 'Account switched on' : 'Account switched off') })
  const reset = useAction((m) => memberLink({ memberId: m.id }), { onDone: (r, m) => setLink({ name: m.name, url: r.link }) })
  const add = useAction(() => memberLink({ newMember: adding }), { onDone: (r) => { setLink({ name: adding.name, url: r.link, isNew: true }); setAdding(null) } })
  const owner = member.accessRole === 'owner'
  const text = link && `${link.isNew ? 'Your OotyMade app account is ready. Open this link to choose a password' : 'Open this link to choose a new password for the OotyMade app'}. It works once and expires soon: ${link.url}`
  return (
    <div>
      <PageHeader title="Users" right={<Button size="sm" onClick={() => setAdding({ name: '', title: '', login: '', accessRole: 'operations' })}>Add person</Button>} />
      <div className="space-y-3 px-5 py-2">
        <Loaded query={query}>{(rows) => rows.map((m) => {
          const locked = m.id === member.id || (m.access_role === 'owner' && !owner)
          return (
            <Card key={m.id} className="space-y-3">
              <div className="flex items-start justify-between gap-2"><div><p className="font-semibold text-slate-900">{m.name}{m.id === member.id && ' (you)'}</p><p className="text-sm text-slate-600">{m.title}</p>{full && <p className="text-xs text-slate-500">{m.last_sign_in_at ? `Last signed in ${ago(m.last_sign_in_at)}` : 'Has never signed in'}</p>}</div><Badge dot tone={m.active ? 'ok' : 'danger'}>{m.active ? 'On' : 'Switched off'}</Badge></div>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-40 flex-1"><Field label="Role"><Select disabled={locked || role.isPending} value={m.access_role} onChange={(e) => { if (window.confirm(`Change ${m.name} to ${roleLabel(e.target.value)}?`)) role.mutate({ id: m.id, role: e.target.value }) }}>{ROLES.filter((r) => owner || r.value !== 'owner' || m.access_role === 'owner').map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select></Field></div>
                {!(m.access_role === 'owner' && !owner) && m.active && <Button variant="outline" disabled={reset.isPending} onClick={() => reset.mutate(m)}>Create reset link</Button>}
                {full && !locked && <Button variant="outline" disabled={active.isPending} onClick={() => { if (window.confirm(m.active ? `Switch off ${m.name}'s account? They lose access at once. Their past work stays.` : `Switch ${m.name}'s account back on?`)) active.mutate({ id: m.id, on: !m.active }) }}>{m.active ? 'Switch off' : 'Switch on'}</Button>}
              </div>
            </Card>
          )
        })}</Loaded>
        {!full && <InlineNotice title="Roles are saved but not enforced yet">Menus and access change when the remaining database updates are applied.</InlineNotice>}
      </div>
      <Sheet open={Boolean(link)} onClose={() => setLink(null)} title={`Link for ${link?.name}`}>
        <div className="space-y-4"><p className="text-sm text-slate-700">Send this only to {link?.name}. It works once, expires soon, and is not shown again.</p><Input readOnly aria-label="Reset link" value={link?.url || ''} onFocus={(e) => e.target.select()} />
          <div className="grid grid-cols-2 gap-3"><Button variant="outline" onClick={() => navigator.clipboard.writeText(link.url).then(() => push('Link copied', { tone: 'success' }), () => push('Could not copy. Select the link and copy it.', { tone: 'error' }))}>Copy</Button><Button as="a" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(text || '')}`}>Share by WhatsApp</Button></div></div>
      </Sheet>
      <Sheet open={Boolean(adding)} onClose={() => setAdding(null)} title="Add a person">
        {adding && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); add.mutate() }}>
          <Field label="Name"><Input required value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} /></Field>
          <Field label="Job title"><Input required value={adding.title} onChange={(e) => setAdding({ ...adding, title: e.target.value })} /></Field>
          <Field label="Email or login name" hint="A real email lets them use Forgot password. A login name like “anita” also works."><Input required autoCapitalize="none" value={adding.login} onChange={(e) => setAdding({ ...adding, login: e.target.value })} /></Field>
          <Field label="Role"><Select value={adding.accessRole} onChange={(e) => setAdding({ ...adding, accessRole: e.target.value })}>{ROLES.filter((r) => owner || r.value !== 'owner').map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select></Field>
          <Button type="submit" className="w-full" disabled={add.isPending}>Create account and link</Button>
        </form>}
      </Sheet>
    </div>
  )
}

const ACTIONS = { 'password.changed': 'changed their password', 'reset_link.created': 'created a reset link', 'user.created': 'added a person', 'user.role_changed': 'changed a role', 'user.switched_off': 'switched off an account', 'user.switched_on': 'switched on an account', 'order.status_changed': 'changed an order status', 'data.exported': 'exported data', 'settings.changed': 'changed settings', 'pack.override': 'overrode a pack check', 'product.cost_changed': 'changed a cost price' }
const VERBS = { insert: 'added', update: 'changed', delete: 'deleted' }
const TABLES = { movements: 'a stock movement', products: 'a product', invoices: 'an invoice', customers: 'a customer', purchase_orders: 'a purchase order', legal_entities: 'a company', couriers: 'a courier', order_requests: 'an order request', suppliers: 'a supplier', documents: 'a document', message_templates: 'a message template' }
const plainAction = (a) => { const [t, v] = a.split('.'); return VERBS[v] ? `${VERBS[v]} ${TABLES[t] || t.replace(/_/g, ' ')}` : a.replace(/[._]/g, ' ') }

export function AuditLog() {
  const [q, setQ] = useState('')
  const [pages, setPages] = useState(1)
  const members = useLoad(['member-names'], () => get(from('team_members').select('id, name')))
  const query = useLoad(['audit', q, pages], () => { let x = from('audit_log').select('*').order('id', { ascending: false }).limit(100 * pages); if (q) x = x.like('action', `${q}%`); return get(x) }, { placeholderData: (p) => p })
  const { push } = useToast()
  const exportAll = async () => { try { const rows = query.data; await exportCsv('audit-log', [['When', (r) => fmtDateTime(r.at)], ['Who', (r) => r.actor_name], ['Action', (r) => r.action], ['On', (r) => r.entity], ['Id', (r) => r.entity_id], ['Detail', (r) => JSON.stringify(r.detail)]], rows) } catch (e) { push(e.message, { tone: 'error' }) } }
  const short = (v) => { const s = typeof v === 'object' && v ? ('from' in v || 'to' in v ? [v.from, v.to].some((x) => x && typeof x === 'object') ? 'changed' : `${v.from ?? '—'} to ${v.to ?? '—'}` : JSON.stringify(v)) : String(v); return s.length > 80 ? `${s.slice(0, 80)}…` : s }
  return (
    <div>
      <PageHeader back title="Audit log" subtitle="Cannot be edited by anyone in the app" right={<Button size="sm" variant="outline" onClick={exportAll} disabled={!query.data?.length}>Export</Button>} />
      <div className="space-y-3 px-5 py-2">
        <Select aria-label="Show" value={q} onChange={(e) => { setQ(e.target.value); setPages(1) }}><option value="">Everything</option><option value="user">People and roles</option><option value="password">Password changes</option><option value="reset_link">Reset links</option><option value="order">Orders</option><option value="movements">Stock</option><option value="products">Products</option><option value="invoices">Invoices</option><option value="approval">Approvals</option><option value="data">Exports</option><option value="settings">Settings</option></Select>
        <Loaded query={query} empty={{ title: 'Nothing recorded yet' }}>{(rows) => <><Card className="!p-0 divide-y divide-slate-100">{rows.map((r) => <div key={r.id} className="px-4 py-3 text-sm"><p><strong>{r.actor_name}</strong> {ACTIONS[r.action] || plainAction(r.action)}{r.entity === 'team_members' && ` (${members.data?.find((m) => m.id === r.entity_id)?.name || ''})`}</p><p className="break-words text-xs text-slate-600">{Object.entries(r.detail).filter(([k, v]) => v !== null && v !== '' && k !== 'id' && !/_id$|_at$|^timestamp$|_by$/.test(k)).slice(0, 8).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${short(v)}`).join(', ')}</p><p className="text-xs text-slate-500">{fmtDateTime(r.at)}</p></div>)}</Card>{rows.length === pages * 100 && <Button variant="outline" className="w-full" onClick={() => setPages(pages + 1)}>Show more</Button>}</>}</Loaded>
      </div>
    </div>
  )
}

const RULES = [
  ['block_uncaptured', 'Stop packing until the payment is captured or marked cleared', 'bool'],
  ['large_adjust_qty', 'Stock changes above this many units need approval', 'num'], ['count_variance_limit', 'Count differences above this many units need approval', 'num'],
  ['stale_days', 'Flag a parcel after this many days without an update', 'num'], ['expiry_alert_days', 'Warn this many days before best before', 'num'],
  ['followup_delivered_days', 'Follow up this many days after delivery', 'num'], ['no_answer_limit', 'Stop trying after this many calls without an answer', 'num'],
]
export function Rules() {
  const { member, reload } = useTeamMember()
  const [f, setF] = useState({})
  const [preview, setPreview] = useState(null)
  const query = useLoad(['settings'], () => get(from('app_settings').select('*').single()))
  const logs = useLoad(['automation'], () => get(from('automation_log').select('*').order('id', { ascending: false }).limit(10)))
  const save = useAction((p) => rpc('update_app_settings', { p }), { done: 'Settings saved', onDone: () => { setF({}); reload() } })
  const run = useAction((dry) => rpc('run_daily_check', { p_dry_run: dry }), { onDone: setPreview })
  return (
    <div>
      <PageHeader back title="Rules and automation" />
      <Loaded query={query}>{(s) => <div className="space-y-6 px-5 py-2">
        <Section title="Limits"><Card><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(f) }}>
          {RULES.map(([k, label, type]) => type === 'bool' ? <label key={k} className="tap flex items-center gap-3 text-sm font-medium"><input type="checkbox" className="h-5 w-5 accent-brand-600" checked={f[k] ?? s[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />{label}</label> : <Field key={k} label={label}><Input type="number" required min="0" className="!w-32" value={f[k] ?? s[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}
          {member.accessRole === 'owner' && <label className="tap flex items-center gap-3 text-sm font-medium"><input type="checkbox" className="h-5 w-5 accent-brand-600" checked={f.admins_see_cost ?? s.admins_see_cost} onChange={(e) => setF({ ...f, admins_see_cost: e.target.checked })} />Admins can see cost and margin</label>}
          <Button type="submit" disabled={!Object.keys(f).length || save.isPending}>Save</Button>
        </form></Card></Section>
        <Section title="Daily check"><Card className="space-y-3 text-sm">
          <p>Creates follow-up tasks and expiry reminders inside the app. It never messages customers. It runs once a day, when the first manager, admin or owner opens the app.</p>
          <p className="font-semibold">It is {s.followup_rules_on ? 'on' : 'off'}.</p>
          <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" disabled={run.isPending} onClick={() => run.mutate(true)}>Preview, change nothing</Button><Button size="sm" variant={s.followup_rules_on ? 'danger' : 'primary'} disabled={save.isPending} onClick={() => { if (s.followup_rules_on || window.confirm('Switch the daily check on? Use Preview first to see what it will create.')) save.mutate({ followup_rules_on: !s.followup_rules_on }) }}>{s.followup_rules_on ? 'Switch off' : 'Switch on'}</Button>{s.followup_rules_on && <Button size="sm" variant="ghost" disabled={run.isPending} onClick={() => run.mutate(false)}>Run now</Button>}</div>
          {preview && <p role="status">{preview.error ? `It failed: ${preview.error}` : preview.skipped || (Object.keys(preview.followups).length ? `${preview.dryRun ? 'Would create' : 'Created'}: ${Object.entries(preview.followups).map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}`).join(', ')}` : 'Nothing to create today')}</p>}
        </Card></Section>
        {logs.data?.length > 0 && <Section title="Last runs"><Card className="!p-0 divide-y divide-slate-100">{logs.data.map((l) => <p key={l.id} className="flex justify-between gap-3 px-4 py-3 text-sm"><span>{fmtDateTime(l.at)}{l.dry_run && ' (preview)'}</span><span className={l.ok ? '' : 'font-semibold text-danger-700'}>{l.ok ? 'Finished' : l.error}</span></p>)}</Card></Section>}
      </div>}</Loaded>
    </div>
  )
}

export function Companies() {
  const [f, setF] = useState(null)
  const query = useEntities()
  const save = useAction((e) => { const row = { legal_name: e.legal_name.trim(), gstin: e.gstin.trim().toUpperCase(), address: e.address.trim(), invoice_prefix: e.invoice_prefix.trim().toUpperCase(), active: e.active }; return get(e.id ? from('legal_entities').update(row).eq('id', e.id) : from('legal_entities').insert(row)) }, { done: 'Company saved', onDone: () => setF(null) })
  return (
    <div>
      <PageHeader back title="Companies" subtitle="Each has its own GSTIN and invoice series" right={<Button size="sm" onClick={() => setF({ legal_name: '', gstin: '', address: '', invoice_prefix: '', active: true })}>Add</Button>} />
      <div className="space-y-3 px-5 py-2">
        <Loaded query={query}>{(rows) => rows.map((e) => <Card key={e.id} className="flex items-start justify-between gap-3 text-sm"><div><p className="font-semibold">{e.legal_name} {!e.active && <Badge>Not in use</Badge>}</p><p>{e.gstin || <span className="text-danger-700">GSTIN missing</span>}</p><p className="text-slate-600">{e.address}</p><p>{e.invoice_prefix ? `Invoices like ${e.invoice_prefix}/26-27/001` : <span className="font-semibold text-danger-700">Set an invoice prefix before confirming orders</span>}</p></div><Button size="sm" variant="outline" onClick={() => setF(e)}>Edit</Button></Card>)}</Loaded>
      </div>
      <Sheet open={Boolean(f)} onClose={() => setF(null)} title="Company">{f && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(f) }}>
        <Field label="Legal name"><Input required value={f.legal_name} onChange={(e) => setF({ ...f, legal_name: e.target.value })} /></Field>
        <Field label="GSTIN"><Input required pattern="[0-9A-Za-z]{15}" title="15 letters and numbers" value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value })} /></Field>
        <Field label="Registered address"><Input required value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="Invoice prefix" hint="Up to 5 letters or numbers, such as OMB. Do not change it during a financial year. The numbers here start at 001: check with your CA that it does not clash with invoices already issued."><Input required maxLength={5} pattern="[A-Za-z0-9]{1,5}" value={f.invoice_prefix} onChange={(e) => setF({ ...f, invoice_prefix: e.target.value })} /></Field>
        <label className="tap flex items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5 accent-brand-600" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />In use</label>
        <Button type="submit" className="w-full" disabled={save.isPending}>Save</Button></form>}</Sheet>
    </div>
  )
}

export function Documents() {
  const [f, setF] = useState(null)
  const query = useLoad(['documents'], () => get(from('documents').select('*').order('expires_on', { nullsFirst: false })))
  const save = useAction((d) => { const row = { name: d.name.trim(), number: d.number.trim(), expires_on: d.expires_on || null, note: d.note.trim(), updated_at: new Date().toISOString() }; return get(d.id ? from('documents').update(row).eq('id', d.id) : from('documents').insert(row)) }, { done: 'Saved', onDone: () => setF(null) })
  const del = useAction((id) => get(from('documents').delete().eq('id', id)), { done: 'Deleted', onDone: () => setF(null) })
  const today = todayIST(), soon = todayIST(30)
  return (
    <div>
      <PageHeader back title="Licences and certificates" right={<Button size="sm" onClick={() => setF({ name: '', number: '', expires_on: '', note: '' })}>Add</Button>} />
      <div className="space-y-3 px-5 py-2"><Loaded query={query} empty={{ title: 'Nothing here yet', subtitle: 'Add FSSAI, GST, trademark and other papers to be reminded before they expire.' }}>{(rows) => rows.map((d) => <Card key={d.id} className="flex items-start justify-between gap-3 text-sm"><div><p className="font-semibold">{d.name}</p><p>{d.number}</p>{d.expires_on && <p className={d.expires_on <= soon ? 'font-semibold text-danger-700' : 'text-slate-600'}>{d.expires_on < today ? 'Expired' : 'Expires'} {fmtDate(d.expires_on)}</p>}{d.note && <p className="text-slate-600">{d.note}</p>}</div><Button size="sm" variant="outline" onClick={() => setF({ ...d, expires_on: d.expires_on || '' })}>Edit</Button></Card>)}</Loaded></div>
      <Sheet open={Boolean(f)} onClose={() => setF(null)} title="Licence or certificate">{f && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(f) }}>{[['name', 'Name', 'text', true], ['number', 'Number', 'text'], ['expires_on', 'Expires on', 'date'], ['note', 'Note', 'text']].map(([k, l, t, req]) => <Field key={k} label={l}><Input type={t} required={req} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}<div className="flex gap-2"><Button type="submit" disabled={save.isPending}>Save</Button>{f.id && <Button type="button" variant="danger" onClick={() => { if (window.confirm(`Delete ${f.name}?`)) del.mutate(f.id) }}>Delete</Button>}</div></form>}</Sheet>
    </div>
  )
}

export function SyncHealth() {
  const query = useLoad(['sync-health'], async () => {
    const [last, uncaptured, unmapped, runs] = await Promise.all([
      get(from('shopify_orders_view').select('synced_at, order_number').order('synced_at', { ascending: false }).limit(1)),
      get(from('orders_view').select('id, label, created_at, customer_name').eq('payment', 'Not captured').neq('status', 'Cancelled').gt('created_at', new Date(Date.now() - 30 * 864e5).toISOString()).order('created_at', { ascending: false }).limit(100)),
      get(from('shopify_order_items_view').select('id', { count: 'exact', head: true }).is('product_id', null)),
      get(from('automation_log').select('*').eq('ok', false).order('id', { ascending: false }).limit(5)),
    ])
    return { last: last[0], uncaptured, unmapped: unmapped?.count ?? 0, runs }
  }, { tables: ['shopify_sync_ping'] })
  return (
    <div>
      <PageHeader back title="Sync health" right={<Button as={Link} to="/shopify-orders" size="sm" variant="outline">Sync now</Button>} />
      <Loaded query={query}>{(d) => <div className="space-y-6 px-5 py-2">
        <div className="grid grid-cols-2 gap-3"><Stat label="Last order received from Shopify" value={d.last ? ago(d.last.synced_at) : 'Never'} sub={d.last && `${d.last.order_number}, ${fmtDateTime(d.last.synced_at)}`} /><Stat label="Order lines not linked to stock" value={num(d.unmapped)} tone={d.unmapped ? 'warn' : undefined} sub={<Link className={TextLink} to="/shopify-sku-mapping">Link SKUs</Link>} /></div>
        {d.runs.length > 0 && <Section title="Recent failures"><Card className="!p-0 divide-y divide-slate-100">{d.runs.map((r) => <p key={r.id} className="px-4 py-3 text-sm">{fmtDateTime(r.at)}: {r.job}, {r.error}</p>)}</Card></Section>}
        <Section title="Payments not captured, last 30 days">{d.uncaptured.length ? <><p className="mb-2 text-sm text-slate-600">Capture these in Shopify before the authorisation runs out.</p><Card className="!p-0 divide-y divide-slate-100">{d.uncaptured.map((o) => <Link key={o.id} to={`/shopify-orders/${o.id}`} className="tap flex items-center justify-between px-4 py-3 text-sm hover:bg-brand-50"><span><strong>{o.label}</strong> {o.customer_name}</span><span>{fmtDate(o.created_at)}</span></Link>)}</Card></> : <p className="text-sm text-slate-600">None.</p>}</Section>
      </div>}</Loaded>
    </div>
  )
}
