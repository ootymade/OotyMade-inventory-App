import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Check, ChevronRight, Printer } from 'lucide-react'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { from, get, getAll } from '../../db/ops.js'
import { listCouriers, setShipment } from '../../db/storage.js'
import { saveOrQueue } from '../../lib/offlineQueue.js'
import { beep } from '../../lib/feedback.js'
import OrderNotes from '../../components/OrderNotes.jsx'
import CodeScanner from '../../components/CodeScanner.jsx'
import { useAction, useLoad, Loaded } from '../../components/blocks.jsx'
import { ActionBar, Badge, Button, Card, EmptyState, Field, InlineNotice, Input, PageHeader, SegmentedControl, Select } from '../../components/ui.jsx'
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
          <div className="space-y-3 px-5 py-2">
            <SegmentedControl value={show} onChange={(v) => setParams({ show: v }, { replace: true })} options={[{ value: 'ready', label: `Ready (${ready.length})` }, { value: 'overdue', label: 'Over 24 hours' }, { value: 'blocked', label: `On hold (${blocked.length})` }]} />
            {sel.length > 0 && <Button as={Link} to={`/labels?ids=${sel.join(',')}`} variant="outline" className="w-full">Print {sel.length} label{sel.length === 1 ? '' : 's'}</Button>}
            {!rows.length && <EmptyState title={show === 'blocked' ? 'Nothing on hold' : 'All packed'} subtitle="New orders appear here by themselves, oldest first." />}
            {rows.map((o) => (
              <Card key={o.id} className="flex items-stretch !p-0">
                <label className="flex w-12 shrink-0 items-center justify-center"><span className="sr-only">Select {o.label} for a label</span><input type="checkbox" className="h-5 w-5 accent-brand-600" checked={sel.includes(o.id)} onChange={(e) => setSel(e.target.checked ? [...sel, o.id] : sel.filter((x) => x !== o.id))} /></label>
                <span aria-hidden="true" className={`my-3 w-1.5 shrink-0 rounded-full ${show === 'blocked' ? 'bg-slate-300' : isOverdue(o) ? 'bg-danger-600' : 'bg-gold'}`} />
                <Link to={`/pack/${o.channel}/${o.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-3 pr-3.5">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2"><strong className="text-[15px] text-slate-900">{o.label}</strong><Badge tone={show === 'blocked' ? 'slate' : isOverdue(o) ? 'danger' : 'warn'} className="!text-xs">{ago(o.created_at)}</Badge></span>
                    <span className="mt-0.5 block truncate text-[13px] text-slate-500">{[o.customer_name || 'No name', o.channel === 'shopify' ? 'Shopify' : 'Direct', o.shipping_address?.city].filter(Boolean).join(' · ')}</span>
                    <span className="mt-1 flex flex-wrap gap-1 empty:hidden">{o.on_hold && <Badge tone="warn">On hold</Badge>}{o.payment_problem && <Badge tone="danger">Payment pending</Badge>}{o.uncaptured && <Badge tone="warn">Payment not captured</Badge>}{o.started && <Badge tone="brand">Started</Badge>}{o.note && <Badge tone="info">Has a note</Badge>}</span>
                  </span>
                  <ChevronRight aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-slate-500" />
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
  // What is checked so far survives going off to print the label and back.
  const keep = `ooty.pack.${id}`
  const [saved] = useState(() => { try { return JSON.parse(sessionStorage.getItem(keep)) || {} } catch { return {} } })
  const [counts, setCounts] = useState(saved.counts || {})
  const [manual, setManual] = useState(saved.manual || {})
  const [wrong, setWrong] = useState(saved.wrong || [])
  useEffect(() => { sessionStorage.setItem(keep, JSON.stringify({ counts, manual, wrong })) }, [keep, counts, manual, wrong])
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
  }, { done: (r) => (r.queued ? 'Saved on this phone. It will be sent when the connection is back.' : 'Packed'), onDone: (r) => { sessionStorage.removeItem(keep); beep(true); navigate(r.queued ? '/pack' : `/pack/${channel}/${id}/courier`, { replace: true }) } })

  return (
    <Loaded query={query}>{({ order, items, batches }) => {
      if (!order) return <><PageHeader back title="Pack" /><EmptyState title="Order not found" subtitle="It may have been cancelled." /></>
      const need = items.reduce((s, i) => s + i.quantity, 0)
      const have = items.reduce((s, i) => s + Math.min(counts[i.id] || 0, i.quantity), 0)
      const all = items.length > 0 && items.every((i) => (counts[i.id] || 0) === i.quantity)
      const blocked = order.on_hold || order.payment_problem
      const next = items.find((i) => (counts[i.id] || 0) < i.quantity)
      const packing = order.stage === 'to_pack'
      return (
        <div>
          <PageHeader back title={`Order ${order.label}`} subtitle={[order.customer_name || 'No name', order.shipping_address?.city, packing ? ago(order.created_at) : fmtDateTime(order.created_at)].filter(Boolean).join(' · ')} right={packing && isOverdue(order) && <Badge tone="danger" className="!text-xs">Overdue</Badge>} />
          <div className="space-y-3.5 px-5 py-2">
            {order.stage !== 'to_pack' && <InlineNotice title="This order is not waiting to be packed" action={order.stage === 'packed' && <Button size="sm" as={Link} to={`/pack/${channel}/${id}/courier`}>Courier and label</Button>}>{order.tracking_number && `${order.courier_name} ${order.tracking_number}`}</InlineNotice>}
            {order.stage !== 'to_pack' && <Card className="!p-0 divide-y divide-slate-100">{items.map((i) => <p key={i.id} className="flex justify-between gap-3 px-4 py-3 text-sm"><span>{i.title}<span className="block text-slate-600">{i.sku}</span></span><strong>× {i.quantity}</strong></p>)}</Card>}
            {blocked && <InlineNotice tone="danger" title={order.on_hold ? 'This order is on hold. Do not pack it.' : 'The payment has a problem. Do not pack it.'}>Ask the manager.</InlineNotice>}
            {order.uncaptured && <InlineNotice title="Payment not captured yet">{member.settings?.block_uncaptured ? 'It cannot be marked packed until the payment is captured or the manager marks it cleared.' : 'You can pack it, but tell the manager.'}</InlineNotice>}
            {order.note && <InlineNotice title="Note on this order">{order.note}</InlineNotice>}
            {order.stage === 'to_pack' && <>
              <CodeScanner onCode={onCode} label="Scan each item" />
              {last && <p role="status" className={`rounded-lg px-4 py-3 text-base font-semibold ${last.ok ? 'bg-ok-50 text-ok-700' : 'bg-danger-50 text-danger-700'}`}>{last.ok ? 'Correct: ' : 'Wrong item. '}{last.text}</p>}
              <div className="flex items-center gap-3"><span aria-hidden="true" className="h-2 flex-1 overflow-hidden rounded bg-[#dcd4bd]"><span className="block h-full rounded bg-brand-600" style={{ width: `${need ? (have / need) * 100 : 0}%` }} /></span><p role="status" className="text-sm font-bold">{have} of {need} checked</p></div>
              <div className="space-y-2">{items.map((i) => {
                const n = counts[i.id] || 0
                const done = n === i.quantity
                const isNext = i === next
                const batch = batches.find((b) => b.product_id === i.product_id)
                return (
                  <div key={i.id} className={`rounded-2xl px-3.5 py-3 ${isNext ? 'border-2 border-gold bg-[#fff8e6]' : 'border border-slate-200 bg-white'}`}>
                    <div className="flex items-center gap-3">
                      {done ? <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ok-600 text-white"><Check aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={3} /></span> : <span aria-hidden="true" className={`h-8 w-8 shrink-0 rounded-full ${isNext ? 'border-[3px] border-gold' : 'border-2 border-slate-300'}`} />}
                      <div className="min-w-0 flex-1"><p className="text-[15px] font-bold leading-tight text-slate-900">{i.title}</p><p className={`mt-0.5 text-[13px] ${isNext ? 'text-[#6b4a00]' : 'text-slate-500'}`}>{[`Qty ${i.quantity}`, isNext && 'Scan this item next', i.location && `Shelf ${i.location}`, batch && `Batch ${batch.batch_no}`, batch?.best_before && `Best before ${fmtDate(batch.best_before)}`, i.sku || 'No code'].filter(Boolean).join(' · ')}</p></div>
                      <p className={`shrink-0 text-lg font-bold ${done ? 'text-ok-700' : 'text-slate-900'}`}>{n}/{i.quantity}<span className="sr-only"> checked</span></p>
                    </div>
                    <div className="flex flex-wrap gap-x-4 pl-11">
                      {!done && <button type="button" className="tap text-left text-[13px] font-semibold text-brand-600 underline underline-offset-2" onClick={() => { setCounts({ ...counts, [i.id]: i.quantity }); setManual({ ...manual, [i.id]: true }) }}>No barcode: I checked {i.quantity === 1 ? 'it' : `all ${i.quantity}`} by eye</button>}
                      {n > 0 && <button type="button" className="tap text-left text-[13px] text-slate-500 underline underline-offset-2" onClick={() => { setCounts({ ...counts, [i.id]: 0 }); setManual({ ...manual, [i.id]: false }) }}>Start again</button>}
                    </div>
                  </div>
                )
              })}</div>
              <ActionBar className="flex gap-2.5"><Button as={Link} to={`/labels?ids=${id}`} size="lg" variant="outline" className="flex-1 !px-2 !text-[15px]"><Printer aria-hidden="true" className="h-5 w-5" />Print label</Button><Button size="lg" className="flex-[1.2] !px-2 !text-[15px]" disabled={!all || blocked || complete.isPending} onClick={() => complete.mutate('')}>{complete.isPending ? 'Saving…' : all ? 'Mark packed' : `Check ${need - have} more`}</Button></ActionBar>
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
        <div className="space-y-4 px-5 py-2">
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
          <div className="space-y-4 px-5 py-2">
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
