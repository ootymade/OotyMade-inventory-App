import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { from, get, getAll, rpc } from '../../db/ops.js'
import ProductPicker from '../../components/ProductPicker.jsx'
import { useAction, useLoad, Loaded, DataTable, Section, TextLink } from '../../components/blocks.jsx'
import { Badge, Button, Card, EmptyState, Field, InlineNotice, Input, PageHeader, SegmentedControl, Select, Textarea } from '../../components/ui.jsx'
import { fmtDate, fmtDateTime, num, todayIST } from '../../lib/format.js'

export function Batches() {
  const { member, can } = useTeamMember()
  const [params, setParams] = useSearchParams()
  const show = params.get('show') || 'all'
  const [form, setForm] = useState(null)
  const days = member.settings?.expiry_alert_days || 30
  const query = useLoad(['batches'], () => getAll(() => from('stock_batches').select('*, products(name, sku, unit)').gt('quantity', 0).order('best_before', { nullsFirst: false }).order('id')), { tables: ['products'] })
  const add = useAction(() => rpc('add_production', { p_product_id: form.product, p_quantity: Number(form.qty), p_batch_no: form.batch, p_made_on: form.made || null, p_best_before: form.best || null, p_note: form.note || '' }), { done: 'Batch added to stock', onDone: () => setForm(null) })
  const today = todayIST(), limit = todayIST(days)
  const tone = (b) => (!b.best_before ? 'slate' : b.best_before < today ? 'danger' : b.best_before <= limit ? 'warn' : 'ok')
  const word = { slate: 'No date', danger: 'Expired', warn: 'Expiring soon', ok: 'Good' }
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  return (
    <div>
      <PageHeader back title="Batches and expiry" right={can('stock.change') && <Button size="sm" onClick={() => setForm({ product: '', qty: '', batch: '', made: today, best: '' })}>Add production</Button>} />
      <div className="space-y-3 px-5 py-2">
        {form && <Card><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); add.mutate() }}><p className="text-sm text-slate-600">For goods made here, such as chocolates and Ooty varkey. This adds to stock.</p><ProductPicker value={form.product} onPick={(p) => setForm({ ...form, product: p?.id || '' })} />
          <div className="grid grid-cols-2 gap-3"><Field label="Quantity"><Input required type="number" min="0" step="any" value={form.qty} onChange={set('qty')} /></Field><Field label="Batch number"><Input required value={form.batch} onChange={set('batch')} /></Field><Field label="Made on"><Input type="date" value={form.made} onChange={set('made')} /></Field><Field label="Best before"><Input type="date" required value={form.best} onChange={set('best')} /></Field></div>
          <div className="flex gap-2"><Button type="submit" disabled={!form.product || add.isPending}>Add to stock</Button><Button type="button" variant="outline" onClick={() => setForm(null)}>Cancel</Button></div></form></Card>}
        <SegmentedControl options={[{ value: 'all', label: 'All batches' }, { value: 'expiring', label: `Expiring in ${days} days` }]} value={show} onChange={(v) => setParams({ show: v }, { replace: true })} />
        <Loaded query={query} empty={{ title: 'No batches yet', subtitle: 'Batches start when you receive a purchase order or add production with a best before date.' }}>{(all) => {
          const rows = show === 'expiring' ? all.filter((b) => b.best_before && b.best_before <= limit) : all
          return rows.length ? <DataTable caption="Batches" rows={rows} columns={[
            { key: 'p', label: 'Product', sort: (b) => b.products.name, render: (b) => <Link className={TextLink} to={`/products/${b.product_id}`}>{b.products.name}</Link> },
            { key: 'b', label: 'Batch', render: (b) => b.batch_no }, { key: 'm', label: 'Made', sort: (b) => b.made_on, render: (b) => fmtDate(b.made_on) }, { key: 'x', label: 'Best before', sort: (b) => b.best_before, render: (b) => fmtDate(b.best_before) },
            { key: 'q', label: 'Left', right: true, sort: (b) => Number(b.quantity), render: (b) => `${num(b.quantity)} ${b.products.unit}` }, { key: 's', label: 'State', render: (b) => <Badge dot tone={tone(b)}>{word[tone(b)]}</Badge> },
          ]} card={(b) => <Link to={`/products/${b.product_id}`}><Card><p className="flex justify-between gap-2 font-semibold"><span>{b.products.name}</span><span className="shrink-0">{num(b.quantity)} {b.products.unit}</span></p><p className="mt-1 flex items-center justify-between text-sm text-slate-700">Batch {b.batch_no}{b.best_before && `, ${fmtDate(b.best_before)}`}<Badge dot tone={tone(b)}>{word[tone(b)]}</Badge></p></Card></Link>} /> : <EmptyState title="Nothing expiring soon" />
        }}</Loaded>
      </div>
    </div>
  )
}

const COUNT = { open: ['Counting', 'brand'], pending: ['Waiting for approval', 'warn'], applied: ['Applied', 'ok'], rejected: ['Rejected', 'danger'] }
export function Counts() {
  const navigate = useNavigate()
  const { can } = useTeamMember()
  const [pick, setPick] = useState([])
  const query = useLoad(['counts'], () => get(from('count_sessions').select('*, count_lines(id)').order('created_at', { ascending: false }).limit(50)))
  const start = useAction((ids) => rpc('start_count', { p_product_ids: ids }), { onDone: (id) => navigate(`/counts/${id}`) })
  return (
    <div>
      <PageHeader title="Stock count" subtitle="A few products a day keeps the stock right" />
      <div className="space-y-5 px-5 py-2">
        <Button size="lg" className="w-full" disabled={start.isPending} onClick={() => start.mutate(null)}>Start today’s count</Button>
        <Card className="space-y-3"><p className="text-sm font-semibold">Or choose the products</p>{pick.map((p) => <p key={p.id} className="flex items-center justify-between text-sm">{p.name}<button type="button" className="tap text-slate-600 underline" onClick={() => setPick(pick.filter((x) => x.id !== p.id))}>Remove</button></p>)}<ProductPicker key={pick.length} label="Add a product" value="" onPick={(p) => p && !pick.some((x) => x.id === p.id) && setPick([...pick, p])} />{pick.length > 0 && <Button variant="outline" onClick={() => start.mutate(pick.map((p) => p.id))} disabled={start.isPending}>Count these {pick.length}</Button>}</Card>
        <Section title="Counts"><Loaded query={query} empty={{ title: 'No counts yet' }}>{(rows) => <Card className="!p-0 divide-y divide-slate-100">{rows.map((c) => <Link key={c.id} to={`/counts/${c.id}`} className="tap flex items-center justify-between gap-2 px-4 py-3 text-sm hover:bg-brand-50"><span>{fmtDateTime(c.created_at)}<span className="block text-slate-600">{c.created_by_name}, {c.count_lines.length} products</span></span><Badge dot tone={COUNT[c.status][1]}>{COUNT[c.status][0]}</Badge></Link>)}</Card>}</Loaded></Section>
        {!can('stock.change') && <p className="text-sm text-slate-600">Your counts are applied after an owner or admin approves them.</p>}
      </div>
    </div>
  )
}

export function CountDetail() {
  const { id } = useParams()
  const [v, setV] = useState({})
  const query = useLoad(['count', id], () => get(from('count_sessions').select('*, count_lines(*, products(name, sku, unit, location))').eq('id', id).maybeSingle()), { refetchOnWindowFocus: false })
  const submit = useAction((lines) => rpc('submit_count', { p_session_id: id, p_lines: lines }), { done: (r) => (r === 'pending' ? 'There is a difference, so it was sent for approval' : 'Count applied') })
  return (
    <Loaded query={query}>{(c) => {
      if (!c) return <><PageHeader back title="Count" /><EmptyState title="Count not found" /></>
      const lines = [...c.count_lines].sort((a, b) => (a.products.location || '~').localeCompare(b.products.location || '~') || a.products.name.localeCompare(b.products.name))
      const open = c.status === 'open'
      return (
        <div>
          <PageHeader back title="Count" subtitle={fmtDateTime(c.created_at)} right={<Badge dot tone={COUNT[c.status][1]}>{COUNT[c.status][0]}</Badge>} />
          <form className="space-y-3 px-5 py-2" onSubmit={(e) => { e.preventDefault(); submit.mutate(lines.map((l) => ({ productId: l.product_id, counted: Number(v[l.product_id]) }))) }}>
            {open && <InlineNotice title="Count what is on the shelf">The app’s number is hidden on purpose, so the count is honest.</InlineNotice>}
            {lines.map((l) => { const d = l.counted - l.expected; return (
              <Card key={l.id} className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="font-semibold text-slate-900">{l.products.name}</p><p className="text-sm text-slate-600">{l.products.sku}{l.products.location && ` · Shelf ${l.products.location}`}</p></div>
                {open ? <Input aria-label={`Counted ${l.products.name}`} required type="number" inputMode="decimal" min="0" step="any" className="!w-28 text-right" value={v[l.product_id] ?? ''} onChange={(e) => setV({ ...v, [l.product_id]: e.target.value })} />
                  : <p className="shrink-0 text-right text-sm">Counted <strong>{num(l.counted)}</strong>, app said {num(l.expected)}<span className={`block font-semibold ${d ? 'text-danger-700' : 'text-ok-700'}`}>{d ? `${d > 0 ? '+' : ''}${num(d)}` : 'Matches'}</span></p>}</Card>) })}
            {open && <Button type="submit" size="lg" className="w-full" disabled={submit.isPending}>Finish count</Button>}
          </form>
        </div>
      )
    }}</Loaded>
  )
}

const CHECKS = ['Product labels and barcodes', 'Best before dates checked', 'Cartons packed and weighed', 'Carton labels pasted', 'Invoice and documents ready', 'Pickup or appointment booked']
const CSTATUS = { planned: ['Planned', 'slate'], ready: ['Ready', 'brand'], sent: ['Sent', 'info'], received: ['Received', 'ok'], cancelled: ['Cancelled', 'danger'] }
const NEXT = { planned: [['ready', 'Mark ready']], ready: [['sent', 'Mark sent'], ['planned', 'Back to planned']], sent: [['received', 'Mark received']] }

export function Consignments() {
  const query = useLoad(['consignments'], () => get(from('consignments').select('*, consignment_lines(quantity)').order('created_at', { ascending: false }).limit(100)))
  const { can } = useTeamMember()
  return (
    <div>
      <PageHeader back title="Consignments" subtitle="Blinkit and Amazon FBA" right={can('purchasing.edit') && <Button as={Link} to="/consignments/new" size="sm">New</Button>} />
      <div className="space-y-3 px-5 py-2">
        <InlineNotice title="A record only">Nothing here creates a shipment or purchase order with Blinkit or Amazon. Do that on their site.</InlineNotice>
        <Loaded query={query} empty={{ title: 'No consignments', subtitle: 'Record one to set its stock aside.' }}>{(rows) => rows.map((c) => <Link key={c.id} to={`/consignments/${c.id}`} className="block"><Card><p className="flex justify-between gap-2 font-semibold">{c.channel} {c.reference}<Badge dot tone={CSTATUS[c.status][1]}>{CSTATUS[c.status][0]}</Badge></p><p className="text-sm text-slate-600">{num(c.consignment_lines.reduce((s, l) => s + Number(l.quantity), 0))} units{c.dispatch_date && `, leaves ${fmtDate(c.dispatch_date)}`}</p></Card></Link>)}</Loaded>
      </div>
    </div>
  )
}

export function ConsignmentDetail() {
  const { id } = useParams()
  const isNew = id === 'new'
  const navigate = useNavigate()
  const { can } = useTeamMember()
  const [f, setF] = useState(isNew ? { channel: 'Blinkit', reference: '', dispatch_date: '', note: '', lines: [] } : null)
  const query = useLoad(['consignment', id], () => get(from('consignments').select('*, consignment_lines(*, products(name, sku, unit, quantity))').eq('id', id).maybeSingle()), { enabled: !isNew })
  const save = useAction(() => rpc('save_consignment', { p_id: isNew ? null : id, p_channel: f.channel, p_reference: f.reference, p_dispatch_date: f.dispatch_date || null, p_note: f.note, p_lines: f.lines.map((l) => ({ productId: l.id, qty: Number(l.qty) })) }), { done: 'Consignment saved', onDone: (cid) => { if (isNew) navigate(`/consignments/${cid}`, { replace: true }); else setF(null) } })
  const move = useAction((s) => rpc('set_consignment_status', { p_id: id, p_status: s }), { done: 'Status changed' })
  const tick = useAction(({ item, done }) => rpc('set_consignment_check', { p_id: id, p_item: item, p_done: done }))
  if (f) return (
    <div><PageHeader back title={isNew ? 'New consignment' : 'Edit consignment'} />
      <form className="space-y-4 px-5 py-2" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Field label="Channel"><Select value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}><option>Blinkit</option><option>Amazon FBA</option></Select></Field>
        <Field label="Their reference" hint="The PO or shipment number from Blinkit or Amazon"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        <Field label="Leaves on"><Input type="date" value={f.dispatch_date || ''} onChange={(e) => setF({ ...f, dispatch_date: e.target.value })} /></Field>
        {f.lines.map((l, n) => <Card key={l.id} className="flex items-center gap-3"><span className="min-w-0 flex-1 text-sm font-semibold">{l.name}</span><Input aria-label={`Quantity of ${l.name}`} required type="number" min="0.001" step="any" className="!w-24" value={l.qty} onChange={(e) => setF({ ...f, lines: f.lines.map((x, i) => (i === n ? { ...x, qty: e.target.value } : x)) })} /><button type="button" className="tap text-sm underline" onClick={() => setF({ ...f, lines: f.lines.filter((_, i) => i !== n) })}>Remove</button></Card>)}
        <ProductPicker key={f.lines.length} label="Add a product" value="" onPick={(p) => p && !f.lines.some((l) => l.id === p.id) && setF({ ...f, lines: [...f.lines, { id: p.id, name: p.name, qty: '' }] })} />
        <Field label="Note"><Textarea rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <Button type="submit" className="w-full" disabled={!f.lines.length || save.isPending}>Save</Button>
      </form></div>
  )
  return (
    <Loaded query={query}>{(c) => {
      if (!c) return <EmptyState title="Consignment not found" />
      const live = ['planned', 'ready'].includes(c.status), edit = can('purchasing.edit')
      const allDone = CHECKS.every((k) => c.checklist[k])
      return (
        <div><PageHeader back title={`${c.channel} ${c.reference}`} subtitle={c.dispatch_date ? `Leaves ${fmtDate(c.dispatch_date)}` : undefined} right={<Badge dot tone={CSTATUS[c.status][1]}>{CSTATUS[c.status][0]}</Badge>} />
          <div className="space-y-5 px-5 py-2">
            <Section title="Products" right={live && edit && <Button size="sm" variant="ghost" onClick={() => setF({ ...c, dispatch_date: c.dispatch_date || '', lines: c.consignment_lines.map((l) => ({ id: l.product_id, name: l.products.name, qty: l.quantity })) })}>Edit</Button>}><Card className="!p-0 divide-y divide-slate-100">{c.consignment_lines.map((l) => <p key={l.id} className="flex justify-between gap-3 px-4 py-3 text-sm"><span>{l.products.name}</span><span className="shrink-0"><strong>{num(l.quantity)}</strong> {l.products.unit}{live && Number(l.products.quantity) < Number(l.quantity) && <span className="block text-danger-700">Only {num(l.products.quantity)} in stock</span>}</span></p>)}</Card></Section>
            <Section title="Checklist"><Card className="!p-0 divide-y divide-slate-100">{CHECKS.map((k) => <label key={k} className="tap flex items-center gap-3 px-4 text-sm"><input type="checkbox" className="h-5 w-5 accent-brand-600" disabled={!live || !can('orders.pack')} checked={Boolean(c.checklist[k])} onChange={(e) => tick.mutate({ item: k, done: e.target.checked })} />{k}</label>)}</Card></Section>
            {c.note && <Card className="text-sm">{c.note}</Card>}
            {edit && <div className="flex flex-wrap gap-2">{(NEXT[c.status] || []).map(([s, l]) => <Button key={s} variant={s === 'planned' ? 'outline' : 'primary'} disabled={move.isPending || (s === 'ready' && !allDone)} onClick={() => { if (s !== 'sent' || window.confirm('Mark it sent? This takes the units out of stock.')) move.mutate(s) }}>{l}</Button>)}{live && <Button variant="danger" onClick={() => { if (window.confirm('Cancel this consignment? Its stock is no longer set aside.')) move.mutate('cancelled') }}>Cancel it</Button>}</div>}
            {live && !allDone && <p className="text-sm text-slate-600">Finish the checklist to mark it ready.</p>}
          </div></div>
      )
    }}</Loaded>
  )
}

export function Reorder() {
  const { can } = useTeamMember()
  const query = useLoad(['reorder'], () => rpc('reorder_suggestions'))
  return (
    <div>
      <PageHeader back title="Reorder suggestions" />
      <div className="space-y-3 px-5 py-2">
        <p className="text-sm text-slate-600">Enough for 30 days at the recent rate, half as much again in April, May and December. It uses recorded stock movements only, so Shopify and marketplace sales that were not entered as stock out are not counted.</p>
        <Loaded query={query} empty={{ title: 'Nothing to reorder' }}>{(rows) => <DataTable caption="Reorder" rowKey={(r) => r.product_id} rows={rows} columns={[
          { key: 'n', label: 'Product', sort: (r) => r.name, render: (r) => <Link className={TextLink} to={`/products/${r.product_id}`}>{r.name}</Link> }, { key: 'q', label: 'In stock', right: true, sort: (r) => Number(r.quantity), render: (r) => num(r.quantity) }, { key: 'r', label: 'Set aside', right: true, render: (r) => num(r.reserved) }, { key: 'u', label: 'Used in 30 days', right: true, sort: (r) => Number(r.used_30), render: (r) => num(r.used_30) }, { key: 's', label: 'Suggested', right: true, sort: (r) => Number(r.suggested), render: (r) => <strong>{num(r.suggested)} {r.unit}</strong> },
          ...(can('purchasing.edit') ? [{ key: 'a', label: '', render: (r) => <Link className={TextLink} to={`/purchase-orders/new?product=${r.product_id}&qty=${r.suggested}&supplier=${r.supplier_id || ''}`}>Create order</Link> }] : []),
        ]} card={(r) => <Card><p className="font-semibold">{r.name}</p><p className="text-sm text-slate-700">{num(r.quantity)} in stock, {num(r.used_30)} used in 30 days</p><p className="mt-1 flex items-center justify-between"><strong>Order {num(r.suggested)} {r.unit}</strong>{can('purchasing.edit') && <Link className={TextLink} to={`/purchase-orders/new?product=${r.product_id}&qty=${r.suggested}&supplier=${r.supplier_id || ''}`}>Create order</Link>}</p></Card>} />}</Loaded>
      </div>
    </div>
  )
}
