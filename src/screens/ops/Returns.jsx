import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { from, get, rpc, safeSearch } from '../../db/ops.js'
import { SALES_CHANNELS } from '../../db/businessInfo.js'
import CodeScanner from '../../components/CodeScanner.jsx'
import ProductPicker from '../../components/ProductPicker.jsx'
import { useAction, useLoad, Loaded, Section, TextLink } from '../../components/blocks.jsx'
import { Badge, Button, Card, EmptyState, Field, InlineNotice, Input, PageHeader, SegmentedControl, Select, Textarea } from '../../components/ui.jsx'
import { fmtDate, fmtDateTime, inr } from '../../lib/format.js'
import { beep } from '../../lib/feedback.js'

const STATUS = { reported: ['Expected', 'slate'], received: ['Return received', 'warn'], inspected: ['Inspected', 'info'], closed: ['Closed', 'ok'] }
const REASONS = ['Customer not available', 'Customer refused', 'Wrong address', 'Damaged in transit', 'Wrong item sent', 'Quality complaint', 'Changed mind', 'Other']
const OUTCOMES = [{ value: 'restock', label: 'Restock' }, { value: 'damaged', label: 'Damaged' }, { value: 'dispose', label: 'Dispose' }]
const TABS = [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }]
const ReturnBadge = ({ s }) => <Badge dot tone={STATUS[s][1]}>{STATUS[s][0]}</Badge>

export function Returns() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') || 'open'
  const query = useLoad(['returns', tab], () => { const q = from('returns').select('*').order('created_at', { ascending: false }).limit(200); return get(tab === 'closed' ? q.eq('status', 'closed') : q.neq('status', 'closed')) }, { tables: ['returns'] })
  return (
    <div>
      <PageHeader title="Returns" right={<Button as={Link} to="/returns/new" size="sm">Open a return</Button>} />
      <div className="space-y-3 px-5 py-2">
        <SegmentedControl options={TABS} value={tab} onChange={(v) => setParams({ tab: v }, { replace: true })} />
        <Loaded query={query} empty={{ title: 'No returns here', subtitle: 'When a parcel comes back, open a return and scan it.' }}>{(rows) => rows.map((r) => <Link key={r.id} to={`/returns/${r.id}`} className="block"><Card><div className="flex items-start justify-between gap-2"><span className="font-semibold text-slate-900">{r.order_label}{r.kind === 'rto' && ' (RTO)'}</span><ReturnBadge s={r.status} /></div><p className="text-sm text-slate-700">{[r.channel, r.customer_name, r.reason].filter(Boolean).join(' · ')}</p><p className="text-xs text-slate-500">Opened {fmtDate(r.created_at)}{r.credit_status === 'requested' && ' · credit note waiting for approval'}</p></Card></Link>)}</Loaded>
      </div>
    </div>
  )
}

export function ReturnNew() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { push } = useToast()
  const [found, setFound] = useState([])
  const [order, setOrder] = useState(null)
  const [other, setOther] = useState(false)
  const [f, setF] = useState({ kind: 'return', reason: '', note: '', label: '', channel: '', courier: '', arrived: false })
  const preset = params.get('order') || params.get('invoice')
  useLoad(['return-order', preset], async () => { const o = await get(from('orders_view').select('*').eq('id', preset).maybeSingle()); setOrder(o); return o }, { enabled: Boolean(preset) })
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const find = async (code) => {
    const s = safeSearch(code)
    if (!s) return
    try {
      const rows = await get(from('orders_view').select('*').or(`label.ilike.*${s}*,tracking_number.ilike.*${s}*,customer_name.ilike.*${s}*`).order('created_at', { ascending: false }).limit(10))
      beep(rows.length > 0)
      setFound(rows)
      const exact = rows.filter((r) => [r.label, r.label.replace('#', ''), r.tracking_number || ''].some((x) => x.toUpperCase() === s.toUpperCase()))
      if (exact.length === 1) setOrder(exact[0])
      if (!rows.length) push(`No order found for ${code}. For a marketplace parcel, use “Not in the app”.`, { tone: 'warn' })
    } catch (err) { push(err.message, { tone: 'error' }) }
  }
  const save = useAction(async () => {
    const id = await rpc('open_return', { p_shopify_order_id: order?.channel === 'shopify' ? order.id : null, p_invoice_id: order?.channel === 'direct' ? order.id : null, p_label: f.label, p_channel: f.channel, p_kind: f.kind, p_reason: f.reason, p_note: f.note, p_courier: f.courier })
    if (f.arrived) await rpc('receive_return', { p_return_id: id })
    return id
  }, { done: 'Return opened', onDone: (id) => navigate(`/returns/${id}`, { replace: true }) })
  return (
    <div>
      <PageHeader back title="Open a return" />
      <div className="space-y-4 px-5 py-2">
        {!order && !other && <>
          <CodeScanner onCode={find} label="Order number, AWB or name" />
          {found.length > 0 && <Card className="!p-0 divide-y divide-slate-100">{found.map((o) => <button key={o.id} type="button" onClick={() => setOrder(o)} className="tap flex w-full items-center justify-between px-4 py-3 text-left text-sm hover:bg-brand-50"><span><span className="block font-semibold">{o.label}</span>{o.customer_name}</span><span className="text-slate-600">{fmtDate(o.created_at)}</span></button>)}</Card>}
          <Button variant="outline" className="w-full" onClick={() => setOther(true)}>Not in the app (marketplace order)</Button>
        </>}
        {(order || other) && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
          {order ? <Card className="flex items-center justify-between"><span><span className="block font-semibold">{order.label}</span><span className="text-sm text-slate-600">{order.customer_name}</span></span><Button type="button" size="sm" variant="ghost" onClick={() => setOrder(null)}>Change</Button></Card> : <>
            <Field label="Marketplace"><Select required value={f.channel} onChange={set('channel')}><option value="">Choose</option>{[...SALES_CHANNELS.filter((c) => c !== 'Direct'), 'Blinkit', 'Amazon FBA'].map((c) => <option key={c}>{c}</option>)}</Select></Field>
            <Field label="Order number"><Input required value={f.label} onChange={set('label')} /></Field>
            <Field label="Courier (optional)"><Input value={f.courier} onChange={set('courier')} /></Field></>}
          <SegmentedControl options={[{ value: 'return', label: 'Customer return' }, { value: 'rto', label: 'Undelivered (RTO)' }]} value={f.kind} onChange={(v) => setF({ ...f, kind: v })} />
          <Field label="Reason"><Select required value={f.reason} onChange={set('reason')}><option value="">Choose a reason</option>{REASONS.map((r) => <option key={r}>{r}</option>)}</Select></Field>
          <Field label="Note (optional)"><Textarea rows={2} value={f.note} onChange={set('note')} /></Field>
          <label className="tap flex items-center gap-3 text-base"><input type="checkbox" className="h-5 w-5 accent-brand-600" checked={f.arrived} onChange={(e) => setF({ ...f, arrived: e.target.checked })} />The parcel is here now</label>
          <Button type="submit" size="lg" className="w-full" disabled={save.isPending}>Open return</Button>
        </form>}
      </div>
    </div>
  )
}

// Shrinks a phone photo to a small JPEG so it can be kept with the return.
async function smallPhoto(file) {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, 1000 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale)
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
  for (const q of [0.7, 0.5, 0.3, 0.15]) { const url = c.toDataURL('image/jpeg', q); if (url.length < 390000) return url }
  throw new Error('This photo is too large')
}

export function ReturnDetail() {
  const { id } = useParams()
  const { can } = useTeamMember()
  const { push } = useToast()
  const [lines, setLines] = useState(null)
  const [credit, setCredit] = useState({ amount: '', reason: '' })
  const query = useLoad(['return', id], async () => {
    const r = await get(from('returns').select('*, return_items(*)').eq('id', id).maybeSingle())
    const orderId = r?.shopify_order_id || r?.invoice_id
    const [items, order] = orderId ? await Promise.all([get(from('pack_items_view').select('*').eq('order_id', orderId)), get(from('orders_view').select('total').eq('id', orderId).maybeSingle())]) : [[], null]
    return { r, items, total: order?.total }
  }, { tables: ['returns', 'approvals'] })
  const receive = useAction(() => rpc('receive_return', { p_return_id: id }), { done: 'Marked received' })
  const inspect = useAction((ls) => rpc('inspect_return', { p_return_id: id, p_items: ls }), { done: (x) => (x === 'pending' ? 'Sent for approval. Stock changes when it is approved.' : 'Inspection saved'), onDone: () => setLines(null) })
  const ask = useAction(() => rpc('request_credit', { p_return_id: id, p_amount: Number(credit.amount), p_reason: credit.reason }), { done: 'Credit note sent for approval' })
  const close = useAction(() => rpc('close_return', { p_return_id: id }), { done: 'Return closed' })

  return (
    <Loaded query={query}>{({ r, items, total }) => {
      if (!r) return <><PageHeader back title="Return" /><EmptyState title="Return not found" /></>
      const ls = lines || (items.length ? items.map((i) => ({ productId: i.product_id || '', name: i.title, qty: i.quantity, outcome: '', note: '', photo: '', batchNo: '', bestBefore: '' })) : [blank()])
      const upd = (n, patch) => setLines(ls.map((l, i) => (i === n ? { ...l, ...patch } : l)))
      const waiting = r.status === 'received' && r.return_items.length > 0
      const to = r.shopify_order_id ? `/shopify-orders/${r.shopify_order_id}` : r.invoice_id ? `/direct-orders/${r.invoice_id}` : ''
      return (
        <div>
          <PageHeader back title={`Return ${r.order_label}`} subtitle={`${r.channel}${r.kind === 'rto' ? ' · RTO' : ''}`} right={<ReturnBadge s={r.status} />} />
          <div className="space-y-5 px-5 py-2">
            <Card className="space-y-1 text-sm"><p><strong>{r.reason}</strong></p>{r.note && <p>{r.note}</p>}<p className="text-slate-600">{[r.customer_name, r.courier_name].filter(Boolean).join(' · ')}</p><p className="text-xs text-slate-500">Opened by {r.created_by_name}, {fmtDateTime(r.created_at)}{r.received_at && `. Received ${fmtDateTime(r.received_at)}`}</p>{to && <Link to={to} className={TextLink}>View order</Link>}</Card>
            {r.status === 'reported' && <Button size="lg" className="w-full" onClick={() => receive.mutate()} disabled={receive.isPending}>The parcel has arrived</Button>}
            {waiting && <InlineNotice title="Waiting for approval">Stock changes only after a manager, admin or owner approves this inspection.</InlineNotice>}
            {r.return_items.length > 0 && <Section title="Inspection"><Card className="!p-0 divide-y divide-slate-100">{r.return_items.map((i) => <div key={i.id} className="flex gap-3 px-4 py-3 text-sm">{i.photo && <a href={i.photo} target="_blank" rel="noreferrer"><img src={i.photo} alt={`Photo of ${i.name}`} className="h-16 w-16 rounded object-cover" /></a>}<div><p className="font-semibold">{i.quantity} × {i.name}</p><p>{OUTCOMES.find((o) => o.value === i.outcome)?.label}{i.batch_no && `, batch ${i.batch_no}`}{i.best_before && `, best before ${fmtDate(i.best_before)}`}</p>{i.note && <p className="text-slate-600">{i.note}</p>}</div></div>)}</Card></Section>}
            {r.status === 'received' && !waiting && <Section title="Inspect each item"><form className="space-y-3" onSubmit={(e) => { e.preventDefault(); const kept = ls.filter((l) => Number(l.qty) > 0); if (kept.some((l) => !l.outcome)) { push('Choose restock, damaged or dispose for every item', { tone: 'error' }); return } inspect.mutate(kept.map((l) => ({ ...l, qty: Number(l.qty) }))) }}>
              {ls.map((l, n) => <Card key={n} className="space-y-3">
                <div className="flex items-end gap-3"><div className="min-w-0 flex-1">{items.length ? <p className="font-semibold">{l.name}</p> : <Field label="Item"><Input required value={l.name} onChange={(e) => upd(n, { name: e.target.value })} /></Field>}</div><div className="w-24"><Field label="Quantity"><Input type="number" min="0" max={items[n]?.quantity} step="any" value={l.qty} onChange={(e) => upd(n, { qty: e.target.value })} /></Field></div></div>
                <SegmentedControl options={OUTCOMES} value={l.outcome} onChange={(v) => upd(n, { outcome: v })} />
                {l.outcome === 'restock' && <><ProductPicker label="Stock product" value={l.productId} onPick={(p) => upd(n, { productId: p?.id || '' })} /><div className="grid grid-cols-2 gap-3"><Field label="Batch number"><Input value={l.batchNo} onChange={(e) => upd(n, { batchNo: e.target.value })} /></Field><Field label="Best before"><Input type="date" value={l.bestBefore} onChange={(e) => upd(n, { bestBefore: e.target.value })} /></Field></div></>}
                {['damaged', 'dispose'].includes(l.outcome) && <><Field label="What is wrong"><Input required value={l.note} onChange={(e) => upd(n, { note: e.target.value })} /></Field><Field label="Photo (needed)"><input type="file" accept="image/*" capture="environment" className="block w-full text-sm" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; try { upd(n, { photo: await smallPhoto(file) }) } catch (err) { push(err.message, { tone: 'error' }) } }} /></Field>{l.photo && <img src={l.photo} alt="Selected" className="h-24 rounded" />}</>}
              </Card>)}
              {!items.length && <Button type="button" variant="ghost" size="sm" onClick={() => setLines([...ls, blank()])}>Add another item</Button>}
              <Button type="submit" size="lg" className="w-full" disabled={inspect.isPending}>Save inspection</Button>
              <p className="text-xs text-slate-600">Set the quantity to 0 for an item that did not come back. The quantity to restock is in stock units.</p>
            </form></Section>}
            {r.status !== 'reported' && r.status !== 'closed' && <Section title="Credit note or refund">
              {r.credit_status === 'none' || r.credit_status === 'rejected' ? <Card><form className="space-y-3" onSubmit={(e) => { e.preventDefault(); ask.mutate() }}>{r.credit_status === 'rejected' && <p className="text-sm text-danger-700">The last request was rejected.</p>}<Field label="Amount" hint={total != null ? `The order total is ${inr(total)}` : undefined}><Input required type="number" min="0.01" step="0.01" value={credit.amount} onChange={(e) => setCredit({ ...credit, amount: e.target.value })} /></Field><Field label="Reason"><Input required value={credit.reason} onChange={(e) => setCredit({ ...credit, reason: e.target.value })} /></Field><Button type="submit" variant="outline" disabled={ask.isPending}>Request approval</Button></form></Card>
                : <Card className="text-sm"><p className="font-semibold">{inr(r.credit_amount)}: {r.credit_status === 'requested' ? 'waiting for approval' : 'approved'}{r.credit_ref && `, ${r.credit_ref}`}</p>{r.credit_status === 'approved' && !r.invoice_id && <p className="mt-1">Now make the refund in Shopify or the marketplace. This app does not move money.</p>}</Card>}
            </Section>}
            {r.status === 'inspected' && can('approvals.decide') && r.credit_status !== 'requested' && <Button variant="outline" className="w-full" onClick={() => close.mutate()} disabled={close.isPending}>Close this return</Button>}
          </div>
        </div>
      )
    }}</Loaded>
  )
}
const blank = () => ({ productId: '', name: '', qty: 1, outcome: '', note: '', photo: '', batchNo: '', bestBefore: '' })
