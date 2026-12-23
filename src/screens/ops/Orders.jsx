import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useInfiniteQuery, keepPreviousData } from '@tanstack/react-query'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { useRealtimeRefresh } from '../../db/useRealtimeRefresh.js'
import { from, get, getAll, safeSearch } from '../../db/ops.js'
import { exportCsv } from '../../lib/csv.js'
import { DataTable, Loaded } from '../../components/blocks.jsx'
import { Badge, Button, Card, EmptyState, PageHeader, SearchBox, Select, StatusBadge } from '../../components/ui.jsx'
import { fmtDate, fmtDateTime, inr } from '../../lib/format.js'

export const STATUSES = ['New', 'Payment pending', 'Ready to pack', 'Packed', 'Dispatched', 'In transit', 'Delivered', 'On hold', 'Cancelled', 'Return received', 'Closed']
const PAYMENTS = ['Paid', 'Not captured', 'Payment pending', 'Refunded', 'Part refunded', 'Voided']
export const orderLink = (o) => (o.channel === 'shopify' ? `/shopify-orders/${o.id}` : `/direct-orders/${o.id}`)
const VIEWS = 'ooty.orderViews'
const PAGE = 50

export default function Orders() {
  const { member, can } = useTeamMember()
  const { push } = useToast()
  // Filters live in the address, so Back returns to the same list.
  const [params, setParams] = useSearchParams()
  const f = Object.fromEntries(['q', 'status', 'channel', 'payment', 'view'].map((k) => [k, params.get(k) || '']))
  const [text, setText] = useState(f.q)
  const [views, setViews] = useState(() => JSON.parse(localStorage.getItem(VIEWS) || '[]'))
  const set = (k, v) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }) }
  useEffect(() => { const t = setTimeout(() => { if (text !== f.q) set('q', text) }, 300); return () => clearTimeout(t) }) // eslint-disable-line react-hooks/exhaustive-deps

  const build = () => {
    let q = from('orders_view').select('*').order('created_at', { ascending: false }).order('id')
    if (f.status) q = q.eq('status', f.status)
    if (f.channel) q = q.eq('channel', f.channel)
    if (f.payment) q = q.eq('payment', f.payment)
    if (f.view === 'stale') {
      const days = member.settings?.stale_days || 5
      q = q.in('status', ['Dispatched', 'In transit']).lt('status_at', new Date(Date.now() - days * 864e5).toISOString()).gt('status_at', new Date(Date.now() - 30 * 864e5).toISOString())
    }
    const s = safeSearch(f.q)
    if (s) {
      const digits = s.replace(/\D/g, '')
      q = q.or([`label.ilike.*${s}*`, `customer_name.ilike.*${s}*`, `tracking_number.ilike.*${s}*`, digits.length >= 5 && `phone_key.like.*${digits.slice(-10)}*`].filter(Boolean).join(','))
    }
    return q
  }
  const query = useInfiniteQuery({
    queryKey: ['orders', f], initialPageParam: 0, placeholderData: keepPreviousData,
    queryFn: ({ pageParam }) => get(build().range(pageParam, pageParam + PAGE - 1)),
    getNextPageParam: (last, all) => (last.length === PAGE ? all.length * PAGE : undefined),
  })
  useRealtimeRefresh(['shopify_sync_ping', 'invoices', 'order_requests', 'returns'], () => query.refetch())

  const saveView = () => {
    const name = window.prompt('Name this view')
    if (!name?.trim()) return
    const next = [...views.filter((v) => v.name !== name.trim()), { name: name.trim(), search: params.toString() }]
    localStorage.setItem(VIEWS, JSON.stringify(next)); setViews(next)
  }
  const removeView = (name) => { const next = views.filter((v) => v.name !== name); localStorage.setItem(VIEWS, JSON.stringify(next)); setViews(next) }
  const doExport = async () => {
    try {
      await exportCsv('orders', [['Order', (r) => r.label], ['Channel', (r) => r.channel], ['Date', (r) => fmtDate(r.created_at)], ['Customer', (r) => r.customer_name], ['Phone', (r) => r.phone_key], ['Status', (r) => r.status], ['Payment', (r) => r.payment], ['Courier', (r) => r.courier_name], ['Tracking', (r) => r.tracking_number], ['Total', (r) => (r.total == null ? '' : Number(r.total))]], await getAll(build))
    } catch (err) { push(err.message, { tone: 'error' }) }
  }
  const active = Object.values(f).some(Boolean)
  const showMoney = can('orders.value')
  const columns = [
    { key: 'label', label: 'Order', sort: (r) => r.label, render: (r) => <Link to={orderLink(r)} className="font-semibold text-brand-600 underline underline-offset-2">{r.label}</Link> },
    { key: 'date', label: 'Date', sort: (r) => r.created_at, render: (r) => <span className="whitespace-nowrap">{fmtDateTime(r.created_at)}</span> },
    { key: 'customer', label: 'Customer', sort: (r) => (r.customer_name || '').toLowerCase(), render: (r) => r.customer_name || 'No name' },
    { key: 'status', label: 'Status', sort: (r) => STATUSES.indexOf(r.status), render: (r) => <StatusBadge kind="order" value={r.status} /> },
    { key: 'payment', label: 'Payment', sort: (r) => r.payment, render: (r) => <span className={r.payment === 'Paid' ? '' : 'font-semibold text-warn-700'}>{r.payment}</span> },
    { key: 'awb', label: 'Tracking', render: (r) => (r.tracking_number ? `${r.courier_name} ${r.tracking_number}` : '—') },
    ...(showMoney ? [{ key: 'total', label: 'Total', right: true, sort: (r) => Number(r.total), render: (r) => inr(r.total) }] : []),
  ]

  return (
    <div>
      <PageHeader title="Orders" right={can('invoices.draft') && <Button as={Link} to="/direct-orders/new" size="sm">New order</Button>} />
      <div className="space-y-3 px-5 py-2">
        <SearchBox aria-label="Search orders" placeholder="Order number, name, phone or tracking number" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Select aria-label="Status" value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">All statuses</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</Select>
          <Select aria-label="Payment" value={f.payment} onChange={(e) => set('payment', e.target.value)}><option value="">All payments</option>{PAYMENTS.map((s) => <option key={s}>{s}</option>)}</Select>
          <Select aria-label="Channel" value={f.channel} onChange={(e) => set('channel', e.target.value)}><option value="">All channels</option><option value="shopify">Shopify</option><option value="direct">Direct and WhatsApp</option></Select>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Button size="sm" variant={f.view === 'stale' ? 'primary' : 'outline'} onClick={() => set('view', f.view ? '' : 'stale')}>No recent update</Button>
          {views.map((v) => <span key={v.name} className="inline-flex items-center rounded-lg border border-slate-300 bg-white"><button type="button" className="tap px-3 font-medium" onClick={() => { const n = new URLSearchParams(v.search); setText(n.get('q') || ''); setParams(n, { replace: true }) }}>{v.name}</button><button type="button" className="tap text-slate-500" aria-label={`Remove view ${v.name}`} onClick={() => removeView(v.name)}>×</button></span>)}
          {active && <><Button size="sm" variant="ghost" onClick={saveView}>Save this view</Button><Button size="sm" variant="ghost" onClick={() => { setText(''); setParams({}, { replace: true }) }}>Clear</Button></>}
          <span className="flex-1" />
          {can('audit.view') && <Button size="sm" variant="ghost" onClick={doExport}>Export CSV</Button>}
        </div>
        <Loaded query={query}>{(d) => {
          const rows = d.pages.flat()
          if (!rows.length) return <EmptyState title="No orders match" subtitle={active ? 'Clear the filters to see every order.' : 'Orders appear here as soon as Shopify syncs or a direct order is added.'} />
          return <>
            <DataTable caption="Orders" rows={rows} columns={columns} rowKey={(r) => r.channel + r.id} card={(r) => (
              <Link to={orderLink(r)}><Card>
                <div className="flex items-start justify-between gap-2"><span className="font-semibold text-slate-900">{r.label}</span><StatusBadge kind="order" value={r.status} /></div>
                <p className="mt-1 text-sm text-slate-700">{r.customer_name || 'No name'}{r.total != null && <span className="float-right font-semibold">{inr(r.total)}</span>}</p>
                <p className="mt-1 flex items-center gap-2 text-xs text-slate-500">{fmtDateTime(r.created_at)}{r.payment !== 'Paid' && <Badge tone="warn">{r.payment}</Badge>}</p>
              </Card></Link>
            )} />
            {query.hasNextPage && <Button variant="outline" className="w-full" onClick={() => query.fetchNextPage()} disabled={query.isFetching}>{query.isFetching ? 'Loading…' : 'Show more'}</Button>}
          </>
        }}</Loaded>
      </div>
    </div>
  )
}
