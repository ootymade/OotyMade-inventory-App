import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { from, get, getAll } from '../../db/ops.js'
import { listCouriers, setShipment } from '../../db/storage.js'
import { saveOrQueue } from '../../lib/offlineQueue.js'
import { beep } from '../../lib/feedback.js'
import OrderNotes from '../../components/OrderNotes.jsx'
import CodeScanner from '../../components/CodeScanner.jsx'
import { useAction, useLoad, Loaded, Section } from '../../components/blocks.jsx'
import { Badge, Button, Card, EmptyState, Field, InlineNotice, Input, PageHeader, SegmentedControl, Select } from '../../components/ui.jsx'
import { ago, fmtDate, fmtDateTime, num } from '../../lib/format.js'

const TABLES = ['shopify_sync_ping', 'invoices', 'order_requests']
const DAY = 864e5
const isOverdue = (o) => Date.now() - new Date(o.created_at) > DAY

export function PackQueue() {
  const [params, setParams] = useSearchParams()
  const show = params.get('show') || 'ready'
  const [sel, setSel] = useState([])
  const query = useLoad(['pack-queue'], () => getAll(() => from('pack_orders_view').select('*').eq('stage', 'to_pack').order('created_at').order('id')), { tables: TABLES })
  return (
    <Loaded query={query}>{(all) => {
      const blocked = all.filter((o) => o.on_hold || o.payment_problem)
      const ready = all.filter((o) => !o.on_hold && !o.payment_problem)
      const rows = show === 'blocked' ? blocked : show === 'overdue' ? ready.filter(isOverdue) : ready
      return (
        <div>
          <PageHeader title="Pack queue" subtitle={`${num(ready.length)} waiting, ${num(ready.filter(isOverdue).length)} over 24 hours`} />
          <div className="space-y-3 px-4 py-2">
            <SegmentedControl value={show} onChange={(v) => setParams({ show: v }, { replace: true })} options={[{ value: 'ready', label: `Ready (${ready.length})` }, { value: 'overdue', label: 'Over 24 hours' }, { value: 'blocked', label: `On hold (${blocked.length})` }]} />
            {sel.length > 0 && <Button as={Link} to={`/labels?ids=${sel.join(',')}`} variant="outline" className="w-full">Print {sel.length} label{sel.length === 1 ? '' : 's'}</Button>}
            {!rows.length && <EmptyState title={show === 'blocked' ? 'Nothing on hold' : 'All packed'} subtitle="New orders appear here by themselves, oldest first." />}
            {rows.map((o) => (
              <Card key={o.id} className="flex items-stretch gap-3 !p-0">
                <label className="flex w-12 shrink-0 items-center justify-center border-r border-slate-100"><span className="sr-only">Select {o.label} for a label</span><input type="checkbox" className="h-5 w-5 accent-brand-600" checked={sel.includes(o.id)} onChange={(e) => setSel(e.target.checked ? [...sel, o.id] : sel.filter((x) => x !== o.id))} /></label>
                <Link to={`/pack/${o.channel}/${o.id}`} className="min-w-0 flex-1 py-4 pr-4">
                  <span className="flex items-center justify-between gap-2"><span className="text-lg font-semibold text-slate-900">{o.label}</span>{isOverdue(o) && show !== 'blocked' ? <Badge tone="danger">{ago(o.created_at)}</Badge> : <span className="text-xs text-slate-500">{ago(o.created_at)}</span>}</span>
                  <span className="block truncate text-sm text-slate-700">{o.customer_name || 'No name'}{o.shipping_address?.city && `, ${o.shipping_address.city}`}</span>
                  <span className="mt-1 flex flex-wrap gap-1">{o.on_hold && <Badge tone="warn">On hold</Badge>}{o.payment_problem && <Badge tone="danger">Payment pending</Badge>}{o.uncaptured && <Badge tone="warn">Payment not captured</Badge>}{o.started && <Badge tone="brand">Started</Badge>}{o.note && <Badge tone="info">Has a note</Badge>}</span>
                </Link>
              </Card>
            ))}
          </div>
        </div>
      )
    }}</Loaded>
  )
}

const norm = (s) => (s || '').trim().toUpperCase()

export function PackOrder() {
  const { channel, id } = useParams()
  const { member, can } = useTeamMember()
  const navigate = useNavigate()
  const [counts, setCounts] = useState({})
  const [manual, setManual] = useState({})
  const [wrong, setWrong] = useState([])
  const [last, setLast] = useState(null)
  const [reason, setReason] = useState('')
  const query = useLoad(['pack-order', id], async () => {
    const [order, items] = await Promise.all([
      get(from('pack_orders_view').select('*').eq('id', id).maybeSingle()),
      get(from('pack_items_view').select('*').eq('order_id', id).order('id')),
    ])
    const pids = [...new Set(items.map((i) => i.product_id).filter(Boolean))]
    const batches = pids.length ? await get(from('stock_batches').select('product_id, batch_no, best_before').in('product_id', pids).gt('quantity', 0).order('best_before', { nullsFirst: false })) : []
    return { order, items, batches }
  }, { refetchOnWindowFocus: false })

  const onCode = (code) => {
    const c = norm(code)
    const lines = query.data.items.filter((i) => c && (norm(i.sku) === c || norm(i.product_sku) === c))
    const open = lines.find((i) => (counts[i.id] || 0) < i.quantity)
    if (open) {
      setCounts({ ...counts, [open.id]: (counts[open.id] || 0) + 1 })
      setLast({ ok: true, text: `${open.title}` })
      beep(true)
    } else {
      setWrong([...wrong, code])
      setLast({ ok: false, text: lines.length ? `Too many: ${lines[0].title}` : `Not in this order: ${code}` })
      beep(false)
    }
  }
  const complete = useAction(async (override) => {
    const lines = query.data.items.map((i) => ({ id: i.id, qty: counts[i.id] || 0, manual: Boolean(manual[i.id]) }))
    return saveOrQueue(member.id, `Pack ${query.data.order.label}`, 'complete_pack', { p_channel: channel, p_order_id: id, p_lines: lines, p_mismatches: wrong.length, p_override: override || null })
  }, { done: (r) => (r.queued ? 'Saved on this phone. It will be sent when the connection is back.' : 'Packed'), onDone: (r) => { beep(true); navigate(r.queued ? '/pack' : `/pack/${channel}/${id}/courier`, { replace: true }) } })

  return (
    <Loaded query={query}>{({ order, items, batches }) => {
      if (!order) return <><PageHeader back title="Pack" /><EmptyState title="Order not found" subtitle="It may have been cancelled." /></>
      const need = items.reduce((s, i) => s + i.quantity, 0)
      const have = items.reduce((s, i) => s + Math.min(counts[i.id] || 0, i.quantity), 0)
      const all = items.length > 0 && items.every((i) => (counts[i.id] || 0) === i.quantity)
      const blocked = order.on_hold || order.payment_problem
      return (
        <div>
          <PageHeader back title={order.label} subtitle={`${order.customer_name || 'No name'} · ${fmtDateTime(order.created_at)}`} />
          <div className="space-y-4 px-4 py-2">
            {order.stage !== 'to_pack' && <InlineNotice title="This order is not waiting to be packed" action={order.stage === 'packed' && <Button size="sm" as={Link} to={`/pack/${channel}/${id}/courier`}>Courier and label</Button>}>{order.tracking_number && `${order.courier_name} ${order.tracking_number}`}</InlineNotice>}
            {order.stage !== 'to_pack' && <Card className="!p-0 divide-y divide-slate-100">{items.map((i) => <p key={i.id} className="flex justify-between gap-3 px-4 py-3 text-sm"><span>{i.title}<span className="block text-slate-600">{i.sku}</span></span><strong>× {i.quantity}</strong></p>)}</Card>}
            {blocked && <InlineNotice tone="danger" title={order.on_hold ? 'This order is on hold. Do not pack it.' : 'The payment has a problem. Do not pack it.'}>Ask the manager.</InlineNotice>}
            {order.uncaptured && <InlineNotice title="Payment not captured yet">{member.settings?.block_uncaptured ? 'It cannot be marked packed until the payment is captured or the manager marks it cleared.' : 'You can pack it, but tell the manager.'}</InlineNotice>}
            {order.note && <InlineNotice title="Note on this order">{order.note}</InlineNotice>}
            {order.stage === 'to_pack' && <>
              <CodeScanner onCode={onCode} label="Scan each item" />
              {last && <p role="status" className={`rounded-lg px-4 py-3 text-base font-semibold ${last.ok ? 'bg-ok-50 text-ok-700' : 'bg-danger-50 text-danger-700'}`}>{last.ok ? 'Correct: ' : 'Wrong item. '}{last.text}</p>}
              <Section title={`Items: ${have} of ${need} checked`}>
                <div className="space-y-2">{items.map((i) => {
                  const n = counts[i.id] || 0
                  const done = n === i.quantity
                  const batch = batches.find((b) => b.product_id === i.product_id)
                  return (
                    <Card key={i.id} className={done ? 'border-ok-500 bg-ok-50' : ''}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0"><p className="font-semibold text-slate-900">{i.title}</p><p className="text-sm text-slate-600">{i.sku || 'No code'}{i.location && ` · Shelf ${i.location}`}</p>{batch && <p className="text-sm font-medium text-slate-800">Pick batch {batch.batch_no}{batch.best_before && `, best before ${fmtDate(batch.best_before)}`}</p>}</div>
                        <p className={`shrink-0 text-xl font-semibold ${done ? 'text-ok-700' : 'text-slate-900'}`}>{n}/{i.quantity}</p>
                      </div>
                      {!done && <button type="button" className="tap mt-1 text-sm font-semibold text-brand-600 underline" onClick={() => { setCounts({ ...counts, [i.id]: i.quantity }); setManual({ ...manual, [i.id]: true }) }}>No barcode: I checked {i.quantity === 1 ? 'it' : `all ${i.quantity}`} by eye</button>}
                      {n > 0 && <button type="button" className="tap ml-4 text-sm text-slate-600 underline" onClick={() => { setCounts({ ...counts, [i.id]: 0 }); setManual({ ...manual, [i.id]: false }) }}>Start again</button>}
                    </Card>
                  )
                })}</div>
              </Section>
              <div className="sticky bottom-[calc(var(--nav-footprint))] bg-slate-50 py-2 md:bottom-0"><Button size="lg" className="w-full" disabled={!all || blocked || complete.isPending} onClick={() => complete.mutate('')}>{complete.isPending ? 'Saving…' : all ? 'Mark packed' : `Check ${need - have} more`}</Button></div>
              {can('approvals.admin') && (!all || blocked || (order.uncaptured && member.settings?.block_uncaptured)) && <Card className="space-y-3"><Field label="Admin override" hint="Marks it packed although the check is not complete. The reason is recorded."><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" /></Field><Button variant="danger" size="sm" disabled={!reason.trim() || complete.isPending} onClick={() => { if (window.confirm(`Mark ${order.label} packed without a full check?`)) complete.mutate(reason) }}>Override and mark packed</Button></Card>}
            </>}
            <OrderNotes {...(channel === 'shopify' ? { shopifyOrderId: id } : { invoiceId: id })} />
          </div>
        </div>
      )
    }}</Loaded>
  )
}

const LAST_COURIER = 'ooty.lastCourier'
export function CourierForm({ order, onSaved }) {
  const couriers = useLoad(['couriers'], listCouriers)
  const [courier, setCourier] = useState(order.courier_name || localStorage.getItem(LAST_COURIER) || '')
  const [awb, setAwb] = useState(order.tracking_number || '')
  const names = [...new Set([...(couriers.data || []).map((c) => c.name), order.courier_name].filter(Boolean))]
  const save = useAction(() => setShipment({ [order.channel === 'shopify' ? 'shopifyOrderId' : 'invoiceId']: order.id, courierName: courier, trackingNumber: awb.trim() }), { done: 'Tracking saved', onDone: () => { localStorage.setItem(LAST_COURIER, courier); onSaved?.() } })
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
      <Field label="Courier"><Select required value={names.includes(courier) ? courier : ''} onChange={(e) => setCourier(e.target.value)}><option value="">Choose a courier</option>{names.map((n) => <option key={n}>{n}</option>)}</Select></Field>
      <Field label="Tracking number (AWB)" hint="Type it, or scan the courier label with a handheld scanner"><Input required autoComplete="off" value={awb} onChange={(e) => setAwb(e.target.value)} /></Field>
      <Button type="submit" className="w-full" disabled={save.isPending || !courier || !awb.trim()}>Save tracking</Button>
    </form>
  )
}

export function PackCourier() {
  const { channel, id } = useParams()
  const navigate = useNavigate()
  const query = useLoad(['pack-order-row', id], () => get(from('pack_orders_view').select('*').eq('id', id).maybeSingle()))
  return (
    <Loaded query={query}>{(order) => order ? (
      <div>
        <PageHeader back title={order.label} subtitle="Label and courier" />
        <div className="space-y-4 px-4 py-2">
          <Card className="space-y-3"><p className="text-sm text-slate-700">{order.customer_name}</p><Button as={Link} to={`/labels?ids=${id}`} variant="outline" className="w-full">Print address label</Button></Card>
          <Card><CourierForm order={{ ...order, channel }} onSaved={() => navigate('/pack')} /></Card>
          <Button as={Link} to="/pack" variant="ghost" className="w-full">Add the tracking number later</Button>
        </div>
      </div>
    ) : <EmptyState title="Order not found" />}</Loaded>
  )
}

const LABEL_FILTERS = [{ value: 'to_pack', label: 'To pack' }, { value: 'packed', label: 'Packed' }]
export function Labels() {
  const [params] = useSearchParams()
  const ids = useMemo(() => (params.get('ids') || '').split(',').filter(Boolean), [params])
  const [stage, setStage] = useState('to_pack')
  const [sel, setSel] = useState(ids)
  const query = useLoad(['labels', stage, ids.join()], async () => {
    const list = await get(from('pack_orders_view').select('*').eq('stage', stage).order('created_at').limit(300))
    const extra = ids.filter((i) => !list.some((o) => o.id === i))
    return extra.length ? [...(await get(from('pack_orders_view').select('*').in('id', extra))), ...list] : list
  })
  return (
    <div>
      <div className="no-print"><PageHeader back title="Address labels" subtitle="A4, two columns" /></div>
      <Loaded query={query}>{(rows) => {
        const chosen = rows.filter((o) => sel.includes(o.id))
        return (
          <div className="space-y-4 px-4 py-2">
            <div className="no-print space-y-3">
              <SegmentedControl options={LABEL_FILTERS} value={stage} onChange={setStage} />
              <div className="flex gap-2"><Button size="lg" className="flex-1" disabled={!chosen.length} onClick={() => window.print()}>Print {chosen.length} label{chosen.length === 1 ? '' : 's'}</Button><Button variant="outline" size="lg" onClick={() => setSel(sel.length ? [] : rows.filter((o) => !o.on_hold && !o.payment_problem).map((o) => o.id))}>{sel.length ? 'Clear' : 'Select all'}</Button></div>
              <Card className="max-h-72 divide-y divide-slate-100 overflow-y-auto !p-0">{rows.length ? rows.map((o) => <label key={o.id} className="tap flex items-center gap-3 px-4 text-sm"><input type="checkbox" className="h-5 w-5 accent-brand-600" checked={sel.includes(o.id)} onChange={(e) => setSel(e.target.checked ? [...sel, o.id] : sel.filter((x) => x !== o.id))} /><span className="font-semibold">{o.label}</span><span className="truncate text-slate-600">{o.customer_name}</span>{(o.on_hold || o.payment_problem) && <Badge tone="warn">{o.on_hold ? 'On hold' : 'Payment pending'}</Badge>}</label>) : <p className="p-4 text-sm text-slate-600">No orders here.</p>}</Card>
            </div>
            <div id="print-area" className="sheet"><div className="label-sheet">{chosen.map((o) => <AddressLabel key={o.id} order={o} />)}</div></div>
          </div>
        )
      }}</Loaded>
    </div>
  )
}

function AddressLabel({ order }) {
  const a = order.shipping_address || {}
  const lines = [a.company, a.address1, a.address2, [a.city, a.province].filter(Boolean).join(', '), a.zip && `PIN: ${a.zip}`, a.country && a.country !== 'India' ? a.country : ''].filter(Boolean)
  const phone = a.phone || order.customer_phone
  return (
    <div className="address-label">
      <div>To,</div>
      <div>{a.name || order.customer_name}</div>
      {lines.length ? lines.map((l, i) => <div key={i}>{l}</div>) : <div>NO ADDRESS ON THIS ORDER</div>}
      {phone && <div>Ph: {phone}</div>}
      <div style={{ marginTop: '2mm', fontSize: '10pt' }}>Order {order.label}</div>
    </div>
  )
}
