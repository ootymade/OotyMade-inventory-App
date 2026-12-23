import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { from, get, getAll } from '../../db/ops.js'
import { exportCsv } from '../../lib/csv.js'
import { useLoad, Loaded, DataTable, Section, Stat, TextLink } from '../../components/blocks.jsx'
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, StatusBadge } from '../../components/ui.jsx'
import { fmtDate, inr, num, todayIST } from '../../lib/format.js'

export const useEntities = (enabled = true) => useLoad(['entities'], () => get(from('legal_entities').select('*').order('created_at')), { enabled, staleTime: 60000 })

export default function Invoices() {
  const { can } = useTeamMember()
  const { push } = useToast()
  const entities = useEntities()
  const [picked, setPicked] = useState('')
  const [month, setMonth] = useState(todayIST().slice(0, 7))
  const list = (entities.data || []).filter((e) => e.active)
  const entity = picked || list[0]?.id || ''
  const start = `${month}-01T00:00:00+05:30`
  const [y, m] = month.split('-').map(Number)
  const end = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01T00:00:00+05:30`
  // One company at a time, always: the two sets of figures are never combined.
  const query = useLoad(['invoice-list', entity, month], async () => {
    const [invoices, drafts, credits] = await Promise.all([
      getAll(() => from('invoices').select('*, invoice_items(*)').eq('entity_id', entity).neq('status', 'draft').gte('created_at', start).lt('created_at', end).order('invoice_number', { ascending: false })),
      get(from('invoices').select('id, customer_name_snapshot, total, created_at').eq('status', 'draft').or(`entity_id.eq.${entity},entity_id.is.null`).order('created_at', { ascending: false }).limit(50)),
      can('invoices.confirm') ? get(from('credit_notes').select('*, invoices(invoice_ref, customer_name_snapshot, customer_gstin_snapshot, customer_state_snapshot, subtotal, cgst, sgst, igst, total)').eq('entity_id', entity).gte('created_at', start).lt('created_at', end).order('ref')) : [],
    ])
    return { invoices, drafts, credits }
  }, { enabled: Boolean(entity && month), tables: ['invoices'] })
  const gst = async ({ invoices, credits }) => {
    const rows = [
      ...[...invoices].reverse().flatMap((i) => i.invoice_items.map((it) => { const share = Number(i.subtotal) ? Number(it.line_total) / Number(i.subtotal) : 0; return { type: i.status === 'cancelled' ? 'Cancelled invoice' : 'Invoice', ref: i.invoice_ref, date: i.created_at, name: i.customer_name_snapshot, gstin: i.customer_gstin_snapshot, state: i.customer_state_snapshot, hsn: it.hsn_code, item: it.name_snapshot, qty: Number(it.quantity), taxable: Number(it.line_total), cgst: i.cgst * share, sgst: i.sgst * share, igst: i.igst * share } })),
      ...credits.map((c) => { const i = c.invoices, k = Number(i.total) ? Number(c.amount) / Number(i.total) : 0; return { type: 'Credit note', ref: c.ref, against: i.invoice_ref, date: c.created_at, name: i.customer_name_snapshot, gstin: i.customer_gstin_snapshot, state: i.customer_state_snapshot, taxable: -i.subtotal * k, cgst: -i.cgst * k, sgst: -i.sgst * k, igst: -i.igst * k } }),
    ]
    const n = (v) => Math.round((v || 0) * 100) / 100
    const e = list.find((x) => x.id === entity)
    try {
      await exportCsv(`gst-${e.invoice_prefix || 'company'}-${month}`, [['Company', () => e.legal_name], ['Company GSTIN', () => e.gstin], ['Type', (r) => r.type], ['Number', (r) => r.ref], ['Against invoice', (r) => r.against], ['Date', (r) => fmtDate(r.date)], ['Customer', (r) => r.name], ['Customer GSTIN', (r) => r.gstin], ['State', (r) => r.state], ['HSN', (r) => r.hsn], ['Item', (r) => r.item], ['Quantity', (r) => r.qty ?? ''], ['Taxable value', (r) => n(r.taxable)], ['CGST', (r) => n(r.cgst)], ['SGST', (r) => n(r.sgst)], ['IGST', (r) => n(r.igst)]], rows)
    } catch (err) { push(err.message, { tone: 'error' }) }
  }
  return (
    <div>
      <PageHeader title="Invoices" right={<Button as={Link} to="/direct-orders/new" size="sm">New order</Button>} />
      <Loaded query={entities}>{() => (
        <div className="space-y-5 px-5 py-2">
          <div className="grid gap-3 sm:grid-cols-2"><Field label="Company"><Select value={entity} onChange={(e) => setPicked(e.target.value)}>{list.map((e) => <option key={e.id} value={e.id}>{e.legal_name}</option>)}</Select></Field><Field label="Month"><Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></Field></div>
          <Loaded query={query}>{(d) => {
            const live = d.invoices.filter((i) => i.status !== 'cancelled')
            return <>
              {can('invoices.confirm') && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Stat label="Invoices" value={num(live.length)} /><Stat label="Invoiced" value={inr(live.reduce((s, i) => s + Number(i.total), 0), 2)} /><Stat label="Credit notes" value={inr(d.credits.reduce((s, c) => s + Number(c.amount), 0), 2)} /></div>}
              {d.drafts.length > 0 && <Section title="Waiting to be confirmed"><Card className="!p-0 divide-y divide-slate-100">{d.drafts.map((i) => <Link key={i.id} to={`/direct-orders/${i.id}`} className="tap flex items-center justify-between px-4 py-3 text-sm hover:bg-brand-50"><span className="font-semibold">{i.customer_name_snapshot}</span><span>{inr(i.total, 2)}</span></Link>)}</Card></Section>}
              <Section title="Invoices" right={can('audit.view') && <Button size="sm" variant="outline" disabled={!d.invoices.length && !d.credits.length} onClick={() => gst(d)}>GST export</Button>}>
                {d.invoices.length ? <DataTable caption="Invoices" rows={d.invoices} columns={[
                  { key: 'r', label: 'Number', sort: (i) => i.invoice_number, render: (i) => <Link className={TextLink} to={`/direct-orders/${i.id}`}>{i.invoice_ref}</Link> }, { key: 'd', label: 'Date', sort: (i) => i.created_at, render: (i) => fmtDate(i.created_at) }, { key: 'c', label: 'Customer', sort: (i) => i.customer_name_snapshot, render: (i) => i.customer_name_snapshot }, { key: 's', label: 'Status', render: (i) => <StatusBadge kind="direct" value={i.status} /> }, { key: 'p', label: 'Payment', render: (i) => (i.payment_status === 'paid' ? 'Paid' : <Badge tone="warn">Payment pending</Badge>) }, { key: 't', label: 'Total', right: true, sort: (i) => Number(i.total), render: (i) => inr(i.total, 2) },
                ]} card={(i) => <Link to={`/direct-orders/${i.id}`}><Card><p className="flex justify-between font-semibold">{i.invoice_ref}<span>{inr(i.total, 2)}</span></p><p className="mt-1 flex items-center justify-between text-sm">{i.customer_name_snapshot}<StatusBadge kind="direct" value={i.status} /></p></Card></Link>} /> : <EmptyState title="No invoices this month" subtitle="Confirm a direct order to create one." />}
              </Section>
              {d.credits.length > 0 && <Section title="Credit notes"><Card className="!p-0 divide-y divide-slate-100">{d.credits.map((c) => <p key={c.id} className="flex justify-between gap-2 px-4 py-3 text-sm"><span><strong>{c.ref}</strong> for {c.invoices.invoice_ref}, {c.invoices.customer_name_snapshot}</span><span>{inr(c.amount, 2)}</span></p>)}</Card></Section>}
            </>
          }}</Loaded>
        </div>
      )}</Loaded>
    </div>
  )
}
