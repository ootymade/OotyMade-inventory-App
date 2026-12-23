import { useState } from 'react'
import { Link } from 'react-router-dom'
import { keepPreviousData } from '@tanstack/react-query'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { rpc } from '../../db/ops.js'
import { exportCsv } from '../../lib/csv.js'
import SalesTrend from '../../components/SalesTrend.jsx'
import { useLoad, Loaded, DataTable, Section, Stat, TextLink } from '../../components/blocks.jsx'
import { Button, Card, Field, Input, PageHeader, SegmentedControl } from '../../components/ui.jsx'
import { fmtDate, inr, num, todayIST } from '../../lib/format.js'

const RANGES = [{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: 'own', label: 'Dates' }]
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—')

// One series, so one colour and no legend. Hover, focus or tap shows the day;
// the same numbers are in the table underneath.
function DayChart({ days, from, to }) {
  const [at, setAt] = useState(null)
  const by = Object.fromEntries(days.map((d) => [d.day, Number(d.orders)]))
  const list = []
  for (let t = new Date(`${from}T00:00:00Z`); t <= new Date(`${to}T00:00:00Z`); t = new Date(t.getTime() + 864e5)) list.push(t.toISOString().slice(0, 10))
  const max = Math.max(1, ...list.map((d) => by[d] || 0))
  return (
    <div>
      <p className="mb-2 h-5 text-sm text-slate-700" aria-live="polite">{at ? <><strong>{num(by[at] || 0)} orders</strong> on {fmtDate(at)}</> : `Highest day: ${num(max)} orders`}</p>
      <div className="flex h-40 items-stretch gap-[2px] border-b border-slate-300" onMouseLeave={() => setAt(null)}>
        {list.map((d) => <button key={d} type="button" tabIndex={list.length > 31 ? -1 : 0} aria-label={`${fmtDate(d)}: ${by[d] || 0} orders`} onMouseEnter={() => setAt(d)} onFocus={() => setAt(d)} onClick={() => setAt(d)} className="flex min-w-0 flex-1 items-end justify-center"><span className={`block w-full max-w-6 rounded-t ${at === d ? 'bg-brand-400' : 'bg-brand-500'}`} style={{ height: `${((by[d] || 0) / max) * 100}%` }} /></button>)}
      </div>
      <p className="mt-1 flex justify-between text-xs text-slate-500"><span>{fmtDate(from)}</span><span>{fmtDate(to)}</span></p>
      <details className="mt-2 text-sm"><summary className="tap flex cursor-pointer items-center font-semibold text-brand-600">Show as a table</summary><div className="max-h-60 overflow-auto"><table className="w-full"><tbody>{list.map((d) => <tr key={d} className="border-b border-slate-100"><td className="py-1">{fmtDate(d)}</td><td className="text-right">{num(by[d] || 0)}</td></tr>)}</tbody></table></div></details>
    </div>
  )
}

export default function Reports() {
  const { can } = useTeamMember()
  const { push } = useToast()
  const [range, setRange] = useState('30')
  const [own, setOwn] = useState({ from: todayIST(-29), to: todayIST() })
  const from = range === 'own' ? own.from : todayIST(1 - Number(range)), to = range === 'own' ? own.to : todayIST()
  const cost = can('cost.view')
  const query = useLoad(['report', from, to], () => rpc('report_business', { p_from: from, p_to: to }), { placeholderData: keepPreviousData, enabled: Boolean(from && to) })
  const margin = useLoad(['margin', from, to], () => rpc('report_margin', { p_from: from, p_to: to }), { enabled: cost && Boolean(from && to), placeholderData: keepPreviousData })
  const Export = ({ name, cols, rows }) => (can('audit.view') && rows.length > 0 ? <Button size="sm" variant="ghost" onClick={() => exportCsv(`${name}-${from}-to-${to}`, cols, rows).catch((e) => push(e.message, { tone: 'error' }))}>Export CSV</Button> : null)
  return (
    <div>
      <PageHeader title="Reports" />
      <div className="space-y-4 px-5 py-2">
        <SegmentedControl options={RANGES} value={range} onChange={setRange} />
        {range === 'own' && <div className="grid grid-cols-2 gap-3"><Field label="From"><Input type="date" max={own.to} value={own.from} onChange={(e) => setOwn({ ...own, from: e.target.value })} /></Field><Field label="To"><Input type="date" min={own.from} value={own.to} onChange={(e) => setOwn({ ...own, to: e.target.value })} /></Field></div>}
        {range !== 'own' && <SalesTrend days={Number(range)} money={can('orders.value')} />}
        <Loaded query={query}>{(d) => {
          const uncaptured = d.channels.reduce((s, c) => s + Number(c.uncaptured || 0), 0)
          const maxOrders = Math.max(1, ...d.channels.map((c) => Number(c.orders)))
          return (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Orders, all channels" value={num(d.channels.reduce((s, c) => s + Number(c.orders), 0))} />
                <Stat label="Shopify not captured" value={inr(uncaptured, 0)} tone={uncaptured ? 'warn' : undefined} sub="Included in Shopify sales below" />
                <Stat label="Dispatched within 24 hours" value={pct(d.dispatch.within24, d.dispatch.dispatched)} sub={d.dispatch.dispatched ? `Half went out within ${d.dispatch.medianHours} hours` : 'Measured from the day this app version went live'} />
                <Stat label="Dispatched with tracking" value={pct(d.dispatch.withTracking, d.dispatch.dispatched)} />
              </div>
              <Section title="Orders per day, all channels"><Card><DayChart days={d.days} from={from} to={to} /></Card></Section>
              <Section title="Sales by channel" right={<Export name="sales-by-channel" rows={d.channels} cols={[['Channel', (r) => r.channel], ['Orders', (r) => Number(r.orders)], ['Amount', (r) => (r.amount == null ? '' : Number(r.amount))]]} />}>
                <DataTable caption="Sales by channel" rowKey={(r) => r.channel} rows={d.channels} columns={[{ key: 'c', label: 'Channel', sort: (r) => r.channel, render: (r) => <>{r.channel}<span className="mt-1 block h-1.5 w-full max-w-60 rounded bg-slate-100"><span className="block h-full rounded bg-brand-500" style={{ width: `${(r.orders / maxOrders) * 100}%` }} /></span></> }, { key: 'o', label: 'Orders', right: true, sort: (r) => Number(r.orders), render: (r) => num(r.orders) }, { key: 'a', label: 'Amount', right: true, sort: (r) => (r.amount == null ? null : Number(r.amount)), render: (r) => (r.amount == null ? 'Not recorded' : inr(r.amount, 0)) }]} />
                <p className="mt-1 text-xs text-slate-600">Marketplaces show only the order counts typed into Daily orders. Each company is shown separately and amounts are not added together.</p>
              </Section>
              <Section title="Products sold (Shopify and direct)" right={<Export name="products-sold" rows={d.skus} cols={[['Product', (r) => r.title], ['SKU', (r) => r.sku], ['Units', (r) => Number(r.units)], ['Sales', (r) => Number(r.amount)]]} />}><DataTable caption="Products sold" rowKey={(r) => r.title + r.sku} rows={d.skus} columns={[{ key: 't', label: 'Product', sort: (r) => r.title, render: (r) => <>{r.title}<span className="block text-xs text-slate-500">{r.sku}</span></> }, { key: 'u', label: 'Units', right: true, sort: (r) => Number(r.units), render: (r) => num(r.units) }, { key: 'a', label: 'Sales', right: true, sort: (r) => Number(r.amount), render: (r) => inr(r.amount, 0) }]} /></Section>
              <Section title="Returns by channel, courier and reason" right={<Export name="returns" rows={d.returns} cols={[['Channel', (r) => r.channel], ['Courier', (r) => r.courier], ['Reason', (r) => r.reason], ['Returns', (r) => r.returns], ['RTO', (r) => r.rto]]} />}>{d.returns.length ? <DataTable caption="Returns" rowKey={(r) => r.channel + r.courier + r.reason} rows={d.returns} columns={[{ key: 'c', label: 'Channel', sort: (r) => r.channel, render: (r) => r.channel }, { key: 'k', label: 'Courier', sort: (r) => r.courier, render: (r) => r.courier }, { key: 'w', label: 'Reason', sort: (r) => r.reason, render: (r) => r.reason }, { key: 'r', label: 'Returns', right: true, sort: (r) => r.returns, render: (r) => num(r.returns) }, { key: 'o', label: 'RTO', right: true, sort: (r) => r.rto, render: (r) => num(r.rto) }]} /> : <p className="text-sm text-slate-600">No returns recorded in this period.</p>}</Section>
              <Section title="Couriers">{d.couriers.length ? <DataTable caption="Couriers" rowKey={(r) => r.courier} rows={d.couriers} columns={[{ key: 'c', label: 'Courier', render: (r) => r.courier }, { key: 'p', label: 'Parcels', right: true, sort: (r) => r.parcels, render: (r) => num(r.parcels) }, { key: 'd', label: 'Delivered', right: true, sort: (r) => r.delivered / r.parcels, render: (r) => pct(r.delivered, r.parcels) }, { key: 'r', label: 'RTO', right: true, sort: (r) => r.rto / r.parcels, render: (r) => pct(r.rto, r.parcels) }, { key: 'a', label: 'Average days', right: true, sort: (r) => r.avg_days, render: (r) => r.avg_days ?? '—' }]} /> : <p className="text-sm text-slate-600">No tracking numbers were saved in this period.</p>}</Section>
              <Section title="Slow stock" right={<Export name="stock-ageing" rows={d.stock} cols={[['Product', (r) => r.name], ['SKU', (r) => r.sku], ['In stock', (r) => Number(r.quantity)], ['Days since last sale or use', (r) => r.days_idle ?? 'Never'], ['Sold in 30 days', (r) => Number(r.sold_30)]]} />}><DataTable caption="Slow stock" rows={d.stock.filter((r) => r.days_idle == null || r.days_idle > 30)} columns={[{ key: 'n', label: 'Product', sort: (r) => r.name, render: (r) => <Link className={TextLink} to={`/products/${r.id}`}>{r.name}</Link> }, { key: 'q', label: 'In stock', right: true, sort: (r) => Number(r.quantity), render: (r) => `${num(r.quantity)} ${r.unit}` }, { key: 'd', label: 'Days since it moved', right: true, sort: (r) => r.days_idle ?? 99999, render: (r) => r.days_idle ?? 'Never' }]} /></Section>
            </div>
          )
        }}</Loaded>
        {cost && <Section title="Cost and margin"><Loaded query={margin}>{(m) => <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Stat label="Stock value at cost" value={inr(m.stockValue, 0)} sub={m.withoutCost ? `${m.withoutCost} products have no cost` : undefined} /><Stat label="Shopify lines not linked to a product" value={num(m.unmappedLines)} tone={m.unmappedLines ? 'warn' : undefined} sub={m.unmappedLines ? 'They are missing from the margin below' : undefined} /></div>
          {m.skus.length ? <DataTable caption="Margin by product" rows={m.skus} columns={[{ key: 'n', label: 'Product', sort: (r) => r.name, render: (r) => r.name }, { key: 'u', label: 'Units', right: true, sort: (r) => Number(r.units), render: (r) => num(r.units) }, { key: 's', label: 'Sales', right: true, sort: (r) => Number(r.sales), render: (r) => inr(r.sales, 0) }, { key: 'c', label: 'Cost', right: true, sort: (r) => Number(r.cost), render: (r) => inr(r.cost, 0) }, { key: 'm', label: 'Margin', right: true, sort: (r) => Number(r.margin), render: (r) => <span className={r.margin < 0 ? 'font-semibold text-danger-700' : ''}>{inr(r.margin, 0)} ({pct(r.margin, r.sales)})</span> }]} /> : <p className="text-sm text-slate-600">No margin yet. Link Shopify SKUs to products and enter cost prices first.</p>}
          <p className="text-xs text-slate-600">Sales less product cost only. Shopify prices can include GST. Discounts, fees, postage and advertising are not taken off.</p></div>}</Loaded></Section>}
      </div>
    </div>
  )
}
