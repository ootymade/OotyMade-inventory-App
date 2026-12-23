import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { from, get, getAll, rpc } from '../../db/ops.js'
import { saveOrQueue, pending } from '../../lib/offlineQueue.js'
import { beep } from '../../lib/feedback.js'
import CodeScanner from '../../components/CodeScanner.jsx'
import { useAction, useLoad, Loaded, Section, TextLink } from '../../components/blocks.jsx'
import { Badge, Button, Card, EmptyState, InlineNotice, PageHeader } from '../../components/ui.jsx'
import { fmtDate, fmtDateTime, fmtTime } from '../../lib/format.js'
import { CourierForm } from './Packing.jsx'

export function Dispatch() {
  const navigate = useNavigate()
  const [open, setOpen] = useState('')
  const query = useLoad(['dispatch'], async () => {
    const [parcels, manifests, onOpen] = await Promise.all([
      getAll(() => from('pack_orders_view').select('*').eq('stage', 'packed').order('created_at').order('id')),
      get(from('manifests').select('*, manifest_items(scanned_at)').order('created_at', { ascending: false }).limit(30)),
      get(from('manifest_items').select('order_id, manifests!inner(status)').eq('manifests.status', 'open')),
    ])
    const taken = new Set(onOpen.map((x) => x.order_id))
    return { parcels: parcels.filter((p) => !taken.has(p.id)), manifests }
  }, { tables: ['shopify_sync_ping', 'invoices', 'manifests', 'manifest_items'] })
  const create = useAction((courier) => rpc('create_manifest', { p_courier: courier }), { onDone: (id) => navigate(`/dispatch/${id}`) })
  return (
    <div>
      <PageHeader title="Dispatch" right={<Button as={Link} to="/tracking" size="sm" variant="outline">Tracking</Button>} />
      <Loaded query={query}>{({ parcels, manifests }) => {
        const missing = parcels.filter((p) => !p.tracking_number)
        const ready = parcels.filter((p) => p.tracking_number && !p.on_hold)
        const couriers = [...new Set(ready.map((p) => p.courier_name))]
        const openM = manifests.filter((m) => m.status === 'open')
        return (
          <div className="space-y-6 px-4 py-2">
            {openM.length > 0 && <Section title="Open manifests"><Card className="!p-0 divide-y divide-slate-100">{openM.map((m) => <Link key={m.id} to={`/dispatch/${m.id}`} className="tap flex items-center justify-between px-4 py-3 text-sm hover:bg-brand-50"><span className="font-semibold">{m.courier_name}</span><span>{m.manifest_items.filter((i) => i.scanned_at).length} of {m.manifest_items.length} scanned</span></Link>)}</Card></Section>}
            <Section title="Ready for handover">
              {couriers.length ? <div className="grid gap-3 sm:grid-cols-2">{couriers.map((c) => { const n = ready.filter((p) => p.courier_name === c).length; return <Card key={c} className="flex items-center justify-between gap-3"><span><span className="block font-semibold text-slate-900">{c}</span><span className="text-sm text-slate-600">{n} parcel{n === 1 ? '' : 's'}</span></span><Button disabled={create.isPending} onClick={() => create.mutate(c)}>Make manifest</Button></Card> })}</div> : <EmptyState title="Nothing ready" subtitle="Packed parcels with a tracking number appear here." />}
            </Section>
            {missing.length > 0 && <Section title="Packed, tracking number missing"><div className="space-y-2">{missing.map((p) => <Card key={p.id}><button type="button" aria-expanded={open === p.id} className="tap flex w-full items-center justify-between text-left" onClick={() => setOpen(open === p.id ? '' : p.id)}><span><span className="block font-semibold">{p.label}</span><span className="text-sm text-slate-600">{p.customer_name}</span></span><Badge tone="warn">Add tracking</Badge></button>{open === p.id && <div className="mt-3 border-t border-slate-100 pt-3"><CourierForm order={p} onSaved={() => setOpen('')} /></div>}</Card>)}</div></Section>}
            {manifests.some((m) => m.status === 'closed') && <Section title="Past manifests"><Card className="!p-0 divide-y divide-slate-100">{manifests.filter((m) => m.status === 'closed').map((m) => <Link key={m.id} to={`/dispatch/${m.id}`} className="tap flex items-center justify-between px-4 py-3 text-sm hover:bg-brand-50"><span>{m.courier_name}, {fmtDate(m.manifest_date)}</span><span>{m.manifest_items.filter((i) => i.scanned_at).length} handed over</span></Link>)}</Card></Section>}
          </div>
        )
      }}</Loaded>
    </div>
  )
}

export function ManifestDetail() {
  const { id } = useParams()
  const { member } = useTeamMember()
  const [last, setLast] = useState(null)
  const query = useLoad(['manifest', id], () => get(from('manifests').select('*, manifest_items(*)').eq('id', id).maybeSingle()), { tables: ['manifest_items'] })
  const close = useAction(() => rpc('close_manifest', { p_manifest_id: id }), { done: (n) => `${n} parcel${n === 1 ? '' : 's'} marked dispatched` })
  const waiting = new Set(pending(member.id).filter((p) => p.args.p_manifest_id === id).map((p) => p.args.p_code.toUpperCase()))
  const onCode = async (code) => {
    const c = code.trim().toUpperCase()
    const hit = query.data.manifest_items.find((i) => [i.tracking_number, i.label, i.label.replace('#', '')].some((x) => x.toUpperCase() === c))
    if (!hit) { beep(false); setLast({ ok: false, text: `Not on this manifest: ${code}` }); return }
    try {
      const r = await saveOrQueue(member.id, `Scan ${hit.label}`, 'scan_manifest', { p_manifest_id: id, p_code: code })
      beep(true)
      setLast({ ok: true, text: r.queued ? `${hit.label} saved on this phone, waiting for a connection` : hit.label })
      query.refetch()
    } catch (err) { beep(false); setLast({ ok: false, text: err.message }) }
  }
  return (
    <Loaded query={query}>{(m) => {
      if (!m) return <><PageHeader back title="Manifest" /><EmptyState title="Manifest not found" /></>
      const items = [...m.manifest_items].sort((a, b) => a.label.localeCompare(b.label))
      const isScanned = (i) => i.scanned_at || waiting.has(i.tracking_number.toUpperCase()) || waiting.has(i.label.toUpperCase())
      const left = items.filter((i) => !isScanned(i))
      const done = items.filter(isScanned)
      return (
        <div>
          <div className="no-print"><PageHeader back title={`${m.courier_name} manifest`} subtitle={`${fmtDate(m.manifest_date)} · ${done.length} of ${items.length} scanned`} right={<Button size="sm" variant="outline" onClick={() => window.print()}>Print</Button>} /></div>
          <div className="no-print space-y-4 px-4 py-2">
            {m.status === 'open' && <CodeScanner onCode={onCode} label="Scan each parcel" />}
            {last && <p role="status" className={`rounded-lg px-4 py-3 text-base font-semibold ${last.ok ? 'bg-ok-50 text-ok-700' : 'bg-danger-50 text-danger-700'}`}>{last.text}</p>}
            {m.status === 'closed' && <InlineNotice title={`Closed by ${m.closed_by_name}, ${fmtDateTime(m.closed_at)}`} />}
            <Section title={m.status === 'open' ? `Not scanned yet (${left.length})` : `Missing at pickup (${left.length})`}>
              {left.length ? <Card className="!p-0 divide-y divide-slate-100">{left.map((i) => <Parcel key={i.id} i={i} />)}</Card> : <p className="text-sm text-slate-600">None. Every parcel was scanned.</p>}
            </Section>
            {done.length > 0 && <Section title={`Scanned (${done.length})`}><Card className="!p-0 divide-y divide-slate-100">{done.map((i) => <Parcel key={i.id} i={i} />)}</Card></Section>}
            {m.status === 'open' && <Button size="lg" className="w-full" disabled={!done.length || waiting.size > 0 || close.isPending} onClick={() => { if (window.confirm(left.length ? `${left.length} parcel(s) were not scanned and will stay as Packed. Mark the other ${done.length} dispatched?` : `Mark ${done.length} parcel(s) dispatched?`)) close.mutate() }}>{waiting.size ? 'Waiting for the connection' : 'Hand over and mark dispatched'}</Button>}
            <p className="text-xs text-slate-500">This changes the status in this app only. Shopify is not updated.</p>
          </div>
          <div id="print-area" className="sheet hidden print:block"><h1 style={{ fontSize: '16pt', fontWeight: 700 }}>OotyMade handover: {m.courier_name}</h1><p>{fmtDate(m.manifest_date)}. Parcels handed over: {done.length}</p>
            <table style={{ width: '100%', marginTop: '6mm', borderCollapse: 'collapse' }}><tbody>{done.map((i, n) => <tr key={i.id} style={{ borderBottom: '1px solid #000' }}><td style={{ padding: '2mm' }}>{n + 1}</td><td>{i.label}</td><td>{i.tracking_number}</td></tr>)}</tbody></table>
            <p style={{ marginTop: '15mm' }}>Received by (courier): ______________________ Time: __________</p></div>
        </div>
      )
    }}</Loaded>
  )
}
const Parcel = ({ i }) => <div className="flex items-center justify-between gap-2 px-4 py-3 text-sm"><Link className={TextLink} to={i.channel === 'shopify' ? `/shopify-orders/${i.order_id}` : `/direct-orders/${i.order_id}`}>{i.label}</Link><span className="text-right">{i.tracking_number}{i.scanned_at && <span className="block text-xs text-slate-500">{i.scanned_by_name}, {fmtTime(i.scanned_at)}</span>}</span></div>
