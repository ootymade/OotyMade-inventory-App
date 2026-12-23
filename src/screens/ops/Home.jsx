import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { keepPreviousData } from '@tanstack/react-query'
import { ArrowRight, ArrowDownRight, ArrowUpRight, CircleCheck, TriangleAlert, CircleAlert, Megaphone } from 'lucide-react'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { from, get, getAll, rpc } from '../../db/ops.js'
import { useLoad, Loaded, TextLink } from '../../components/blocks.jsx'
import { Button, SegmentedControl, Skeleton, StatusBadge } from '../../components/ui.jsx'
import Trend from '../../components/Trend.jsx'
import { ago, fmtDate, inr, num, todayIST } from '../../lib/format.js'
import { orderLink } from './Orders.jsx'

const TABLES = ['shopify_sync_ping', 'approvals', 'returns', 'followup_tasks', 'invoices']
const ORDERS = ['shopify_sync_ping', 'invoices', 'order_requests']
const DAY = 864e5
const dayOf = (v) => new Date(new Date(v).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10)
const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`
const isLate = (v) => Date.now() - new Date(v) > DAY
const wait = (v) => { const h = Math.floor((Date.now() - new Date(v)) / 3600e3); return h < 1 ? 'new' : h < 48 ? `${h}h` : `${Math.floor(h / 24)}d` }

const ACTIONS = {
  operations: [['Receive a return', '/returns/new'], ['Count stock', '/counts']],
  sales: [['New direct order', '/direct-orders/new'], ['My tasks', '/follow-ups']],
}
const OFFICE = [['New direct order', '/direct-orders/new'], ['Open a return', '/returns/new']]

function Panel({ title, sub, link, children, className = '' }) {
  return (
    <section className={`min-w-0 rounded-lg border border-slate-200 bg-white ${className}`}>
      <div className="flex items-start justify-between gap-3 px-4 pb-3 pt-4 sm:px-5">
        <div className="min-w-0"><h2 className="text-base font-semibold text-slate-900">{title}</h2>{sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}</div>
        {link && <Link to={link[1]} className="tap -my-3 flex shrink-0 items-center justify-end gap-1 text-sm font-semibold text-brand-600 hover:underline">{link[0]}<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>}
      </div>
      {children}
    </section>
  )
}
const Rows = ({ children }) => <div className="divide-y divide-slate-100 pb-2">{children}</div>
const row = 'flex min-h-14 items-center gap-3 px-4 py-2.5 text-sm hover:bg-brand-50 sm:px-5'
const Quiet = ({ children }) => <p className="px-4 pb-5 text-sm text-slate-600 sm:px-5">{children}</p>

// A panel's own loading and error states, so one slow part never hides the rest.
function Part({ query, lines = 4, children }) {
  if (query.data === undefined && query.error) return <Quiet>This could not be loaded. <button type="button" className={TextLink} onClick={() => query.refetch()}>Try again</button></Quiet>
  if (query.data === undefined) return <div aria-label="Loading" className="space-y-2 px-4 pb-4 sm:px-5">{Array.from({ length: lines }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>
  return children(query.data)
}

// ---------- the job in front of everyone: orders waiting to leave ----------
function Dispatch({ d }) {
  const queue = useLoad(['pack-queue'], () => getAll(() => from('pack_orders_view').select('*').eq('stage', 'to_pack').order('created_at').order('id')), { tables: ORDERS })
  const oldest = (queue.data || []).filter((o) => !o.on_hold && !o.payment_problem).slice(0, 4)
  const steps = [
    ['Packed, ready to hand over', d.packed, '/dispatch', d.noTracking > 0 && `${num(d.noTracking)} without tracking`],
    ['Open handover lists', d.openManifests, '/dispatch'],
    ['On hold', d.onHold, '/pack?show=blocked'],
    ['With courier, no recent update', d.stale, '/orders?view=stale'],
  ]
  return (
    <section aria-label="Packing and dispatch" className="overflow-hidden rounded-lg bg-brand-600 text-white lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="flex items-baseline gap-3"><span className="text-6xl font-semibold leading-none tracking-tight">{num(d.toPack)}</span><span className="text-lg text-white/90">{d.toPack === 1 ? 'order' : 'orders'} to pack</span></p>
          {d.toPack > 0 && <Link to="/pack" className="tap flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-gold px-5 sm:w-auto font-semibold text-brand-900 hover:bg-[#d8b95f]">Start packing<ArrowRight aria-hidden="true" className="h-5 w-5" /></Link>}
        </div>
        <p className="mt-4 text-sm text-white/85">{!d.toPack ? 'Everything is packed. New orders appear here by themselves.' : d.overdue > 0 ? <><strong className="text-gold">{plural(d.overdue, 'order')}</strong> waiting more than 24 hours. Oldest first:</> : 'All came in within the last 24 hours. Oldest first:'}</p>
        {oldest.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-2">
            {oldest.map((o) => {
              const late = isLate(o.created_at)
              return <li key={o.id}><Link to={`/pack/${o.channel}/${o.id}`} className={`tap flex items-center gap-2 rounded-lg border px-3 text-sm font-semibold hover:bg-white/10 ${late ? 'border-gold' : 'border-white/30'}`}>{o.label}<span className={`font-medium ${late ? 'text-gold' : 'text-white/80'}`}>{wait(o.created_at)}</span></Link></li>
            })}
          </ul>
        )}
      </div>
      <div className="flex flex-col divide-y divide-white/15 border-t border-white/15 lg:border-l lg:border-t-0">
        {steps.map(([label, value, to, extra]) => (
          <Link key={label} to={to} className="flex min-h-14 flex-1 items-center gap-3 px-5 py-2 hover:bg-brand-700 sm:px-6">
            <span className="min-w-0 flex-1 text-sm"><span className={value > 0 ? 'text-white' : 'text-white/75'}>{label}</span>{extra && <span className="block text-xs font-medium text-gold">{extra}</span>}</span>
            <span className={`text-2xl font-semibold leading-none ${value > 0 ? 'text-white' : 'text-white/60'}`}>{num(value)}</span>
          </Link>
        ))}
      </div>
    </section>
  )
}

// ---------- only what needs a person, most urgent first ----------
function Attention({ d, can, stockPanel, taskPanel }) {
  const counts = useLoad(['last-counts'], () => get(from('daily_order_counts').select('order_date').gt('order_count', 0).neq('channel', 'Direct').order('order_date', { ascending: false }).limit(1)), { enabled: can('counts.edit') })
  const lastCount = counts.data?.[0]?.order_date
  const list = [
    ['danger', taskPanel ? 0 : d.followupsOverdue, 'Follow-ups overdue', 'Customers are waiting for a call or message', '/follow-ups'],
    ['warn', d.approvals, 'Approvals waiting', 'Stock changes, returns or cancellations', '/approvals'],
    ['warn', d.uncaptured, 'Payments not captured', 'Capture them in Shopify before they expire', '/orders?payment=Not captured'],
    ['warn', d.returnsToInspect, 'Returns to receive or inspect', 'Stock comes back only after inspection', '/returns'],
    ['warn', d.nearExpiry, 'Batches near or past best before', 'Sell first, or write off', '/batches?show=expiring'],
    ['warn', taskPanel ? 0 : (d.followupsDue || 0) - (d.followupsOverdue || 0), 'Follow-ups due today', '', '/follow-ups'],
    ['warn', stockPanel ? 0 : d.lowStock, 'Products low or out of stock', 'At or below their low-stock level', '/products?filter=low-stock'],
  ].filter(([, n]) => n > 0)
  const stale = counts.data && (!lastCount || lastCount < todayIST(-2))
  return (
    <Panel title="Needs attention">
      {!list.length && !stale ? <p className="flex items-center gap-2 px-4 pb-5 text-sm text-ok-700 sm:px-5"><CircleCheck aria-hidden="true" className="h-5 w-5" />Nothing is waiting. You are up to date.</p> : (
        <Rows>
          {list.map(([tone, n, title, why, to]) => {
            const Icon = tone === 'danger' ? CircleAlert : TriangleAlert
            return <Link key={title} to={to} className={row}><Icon aria-hidden="true" className={`h-5 w-5 shrink-0 ${tone === 'danger' ? 'text-danger-600' : 'text-warn-500'}`} /><span className="min-w-0 flex-1"><span className="block font-semibold text-slate-900">{title}</span>{why && <span className="block text-slate-600">{why}</span>}</span><strong className="text-lg text-slate-900">{num(n)}</strong></Link>
          })}
          {stale && <Link to="/daily-orders" className={row}><TriangleAlert aria-hidden="true" className="h-5 w-5 shrink-0 text-warn-500" /><span className="min-w-0 flex-1"><span className="block font-semibold text-slate-900">Marketplace orders not entered</span><span className="block text-slate-600">{lastCount ? `Last entered for ${fmtDate(lastCount)}` : 'None entered yet'}</span></span><ArrowRight aria-hidden="true" className="h-5 w-5 text-slate-500" /></Link>}
        </Rows>
      )}
    </Panel>
  )
}

// ---------- Shopify trend ----------
const PAID = ['Paid', 'Not captured', 'Part refunded']
const short = (n) => (n >= 1e5 ? `₹${+(n / 1e5).toFixed(1)}L` : n >= 1000 ? `₹${+(n / 1000).toFixed(1)}k` : `₹${num(n)}`)

function Delta({ now, before, days }) {
  if (!before) return <span className="text-xs text-slate-500">{days} days</span>
  const p = Math.round(((now - before) / before) * 100)
  const Icon = p < 0 ? ArrowDownRight : ArrowUpRight
  return <span className={`flex items-center gap-1 text-xs font-semibold ${p > 0 ? 'text-ok-700' : p < 0 ? 'text-danger-700' : 'text-slate-600'}`}>{p !== 0 && <Icon aria-hidden="true" className="h-4 w-4" />}{p === 0 ? 'Same as before' : `${p > 0 ? '+' : ''}${p}%`}</span>
}

function Sales({ days, money, className }) {
  const [metric, setMetric] = useState('orders')
  const query = useLoad(['home-shopify', days], async () => {
    const start = new Date(`${todayIST(1 - days)}T00:00:00+05:30`)
    const [rows, first] = await Promise.all([
      getAll(() => from('orders_view').select('id, created_at, total').eq('channel', 'shopify').neq('status', 'Cancelled').in('payment', PAID).gte('created_at', new Date(start - days * DAY).toISOString()).order('created_at').order('id')),
      get(from('orders_view').select('created_at').eq('channel', 'shopify').order('created_at').limit(1)),
    ])
    return { rows, span: days, start: start.getTime(), at: Date.now(), first: first[0]?.created_at }
  }, { tables: ['shopify_sync_ping'], placeholderData: keepPreviousData })
  return (
    <Panel title="Shopify orders" sub="Paid and to-be-captured orders, without cancelled ones" className={className}>
      <Part query={query} lines={6}>{({ rows, span, start, at, first }) => {
        // The earlier period stops at the same time of day, and is only used
        // when the app holds orders for all of it.
        const full = first && new Date(first).getTime() <= start - span * DAY
        const sum = (list) => { const orders = list.length, sales = list.reduce((s, r) => s + Number(r.total || 0), 0); return { orders, sales, average: orders ? sales / orders : 0 } }
        const t = (r) => new Date(r.created_at).getTime()
        const now = sum(rows.filter((r) => t(r) >= start))
        const before = full ? sum(rows.filter((r) => t(r) >= start - span * DAY && t(r) < at - span * DAY)) : {}
        const byDay = {}
        rows.forEach((r) => { if (t(r) >= start) (byDay[dayOf(r.created_at)] ||= []).push(r) })
        const points = Array.from({ length: span }, (_, i) => { const day = todayIST(i + 1 - span); return { day, value: sum(byDay[day] || [])[metric] } })
        const tabs = [['orders', 'Orders', num], ...(money ? [['sales', 'Sales', (v) => inr(v, 0)], ['average', 'Average order', (v) => inr(v, 0)]] : [])]
        const [, label, format] = tabs.find(([k]) => k === metric)
        return (
          <div className={`px-4 pb-2 sm:px-5 ${query.isPlaceholderData ? 'opacity-60' : ''}`}>
            <div role="group" aria-label="Choose what the chart shows" className="grid grid-cols-3 border-b border-slate-200">
              {tabs.map(([k, l, f]) => (
                <button key={k} type="button" aria-pressed={metric === k} onClick={() => setMetric(k)} className={`tap -mb-px min-w-0 border-b-[3px] py-3 pr-2 text-left ${metric === k ? 'border-brand-600' : 'border-transparent hover:border-slate-300'}`}>
                  <span className="block truncate text-xs text-slate-600 sm:text-sm">{l}</span>
                  <span className={`block text-lg font-semibold leading-tight sm:text-2xl ${metric === k ? 'text-slate-900' : 'text-slate-700'}`}>{f(now[k])}</span>
                  <Delta now={now[k]} before={before[k]} days={span} />
                </button>
              ))}
            </div>
            <Trend points={points} label={label} format={format} axis={metric === 'orders' ? num : short} whole={metric === 'orders'} unit={metric === 'orders' ? 'orders' : ''} />
            <p className="pb-2 text-xs text-slate-500">{full ? `Compared with the ${span} days before, up to the same time of day.` : first ? `No comparison yet: this app has orders from ${fmtDate(first)}.` : 'No Shopify orders yet.'}</p>
          </div>
        )
      }}</Part>
    </Panel>
  )
}

// ---------- channels and best sellers, from the same report ----------
function Ranked({ list, name, value, note }) {
  const max = Math.max(1, ...list.map(value))
  return <ul className="space-y-3 px-4 pb-5 sm:px-5">{list.map((r) => <li key={name(r)} className="text-sm"><span className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate text-slate-800">{name(r)}</span><span className="shrink-0 text-slate-600"><strong className="text-slate-900">{num(value(r))}</strong>{note(r)}</span></span><span aria-hidden="true" className="mt-1.5 block h-1.5 rounded-full bg-slate-100"><span className="block h-full rounded-full bg-brand-500" style={{ width: `${(value(r) / max) * 100}%` }} /></span></li>)}</ul>
}
function Channels({ query, days }) {
  return <Panel title="Orders by channel" sub={`Last ${days} days`} link={['Reports', '/reports']}><Part query={query}>{(r) => (r.channels.length ? <Ranked list={r.channels} name={(c) => c.channel} value={(c) => Number(c.orders)} note={(c) => (c.amount == null ? '' : ` · ${inr(c.amount, 0)}`)} /> : <Quiet>No orders in this period.</Quiet>)}</Part><p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-600 sm:px-5">Marketplaces show the counts your team types in. <Link to="/daily-orders" className={TextLink}>Enter counts</Link></p></Panel>
}
function BestSellers({ query, days }) {
  return <Panel title="Best sellers" sub={`Units sold in the last ${days} days`} link={['Reports', '/reports']}><Part query={query}>{(r) => (r.skus.length ? <Ranked list={r.skus.slice(0, 6)} name={(s) => s.title} value={(s) => Number(s.units)} note={() => ''} /> : <Quiet>Nothing sold in this period.</Quiet>)}</Part></Panel>
}

function LowStock() {
  const query = useLoad(['home-low'], () => getAll(() => from('products').select('id, name, quantity, unit, low_stock_threshold').eq('has_been_counted', true).order('id')), { tables: ['products'] })
  return (
    <Panel title="Running out" link={['Stock', '/products?filter=low-stock']}>
      <Part query={query}>{(all) => {
        const low = all.map((p) => ({ ...p, q: Number(p.quantity), t: Number(p.low_stock_threshold) })).filter((p) => p.q <= p.t)
        // Products about to run out come before those already at zero, because
        // there is still time to act on them.
        const out = low.filter((p) => p.q <= 0).length
        const next = low.filter((p) => p.q > 0).sort((a, b) => a.q / a.t - b.q / b.t)
        if (!low.length) return <Quiet>Every counted product is above its low-stock level.</Quiet>
        return (
          <>
            <p className="px-4 pb-1 text-sm text-slate-600 sm:px-5"><strong className={out ? 'text-danger-700' : ''}>{num(out)}</strong> already at zero, <strong className="text-slate-900">{num(next.length)}</strong> running low.</p>
            <Rows>{(next.length ? next : low).slice(0, 5).map((p) => (
              <Link key={p.id} to={`/products/${p.id}`} className={row}><span className="min-w-0 flex-1 truncate text-slate-800">{p.name}</span><span className="shrink-0 text-right"><strong className={p.q <= 0 ? 'text-danger-700' : 'text-slate-900'}>{num(p.q)} {p.unit}</strong><span className="block text-xs text-slate-500">low at {num(p.t)}</span></span></Link>
            ))}</Rows>
          </>
        )
      }}</Part>
    </Panel>
  )
}

function Recent({ className }) {
  const query = useLoad(['home-recent'], () => get(from('orders_view').select('*').order('created_at', { ascending: false }).order('id').limit(6)), { tables: ORDERS })
  return (
    <Panel title="Latest orders" link={['All orders', '/orders']} className={className}>
      <Part query={query} lines={6}>{(list) => (list.length ? <Rows>{list.map((o) => (
        <Link key={o.id} to={orderLink(o)} className={row}>
          <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-slate-900">{o.label} <span className="font-normal text-slate-700">{o.customer_name || 'No name'}</span></span><span className="block text-xs text-slate-500">{ago(o.created_at)}{o.payment !== 'Paid' && ` · ${o.payment}`}</span></span>
          <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row-reverse sm:items-center sm:gap-4">{o.total != null && <strong className="text-right text-slate-900 sm:min-w-20">{inr(o.total, 0)}</strong>}<StatusBadge kind="order" value={o.status} /></span>
        </Link>
      ))}</Rows> : <Quiet>No orders yet.</Quiet>)}</Part>
    </Panel>
  )
}

function MyWork() {
  const mine = useLoad(['my-followups'], () => get(from('followup_tasks').select('*').eq('status', 'open').lte('due_date', todayIST()).order('due_date').limit(5)))
  const drafts = useLoad(['my-drafts'], () => get(from('invoices').select('id, customer_name_snapshot, created_at').eq('status', 'draft').order('created_at', { ascending: false }).limit(5)))
  return (
    <>
      <Panel title="Follow-ups due" link={['All follow-ups', '/follow-ups']}><Part query={mine}>{(l) => (l.length ? <Rows>{l.map((t) => <Link key={t.id} to="/follow-ups" className={row}><span className="min-w-0 flex-1"><span className="block font-semibold text-slate-900">{t.title}</span><span className="block text-slate-600">{[t.customer_name, t.order_label].filter(Boolean).join(' · ')}</span></span><span className={`shrink-0 text-xs font-semibold ${t.due_date < todayIST() ? 'text-danger-700' : 'text-slate-600'}`}>{t.due_date < todayIST() ? fmtDate(t.due_date) : 'Today'}</span></Link>)}</Rows> : <Quiet>No follow-ups are due today.</Quiet>)}</Part></Panel>
      <Panel title="Draft direct orders" link={['All direct orders', '/direct-orders']}><Part query={drafts}>{(l) => (l.length ? <Rows>{l.map((t) => <Link key={t.id} to={`/direct-orders/${t.id}`} className={row}><span className="min-w-0 flex-1 truncate font-semibold text-slate-900">{t.customer_name_snapshot}</span><span className="text-slate-600">{fmtDate(t.created_at)}</span></Link>)}</Rows> : <Quiet>No drafts are waiting.</Quiet>)}</Part></Panel>
    </>
  )
}

const RANGES = [7, 30, 90].map((d) => ({ value: d, label: `${d} days` }))

function Business({ can, d }) {
  const [days, setDays] = useState(30)
  const query = useLoad(['home-report', days], () => rpc('report_business', { p_from: todayIST(1 - days), p_to: todayIST() }), { placeholderData: keepPreviousData })
  const today = d.salesToday || []
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3 pt-2">
        <div><h2 className="font-display text-xl font-semibold text-brand-600">How the business is doing</h2>
          <p className="text-sm text-slate-600">{today.some((s) => s.orders > 0) ? <>Today: {today.filter((s) => s.orders > 0).map((s) => `${s.channel} ${plural(s.orders, 'order')}${s.amount != null ? `, ${inr(s.amount, 0)}` : ''}`).join(' · ')}</> : 'No orders yet today'}</p></div>
        <SegmentedControl options={RANGES} value={days} onChange={setDays} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Sales days={days} money={can('orders.value')} className="lg:col-span-2" />
        <Channels query={query} days={days} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3"><Recent className="lg:col-span-2" /><BestSellers query={query} days={days} /></div>
    </>
  )
}

export default function Home() {
  const { member, can } = useTeamMember()
  const role = member.accessRole
  const query = useLoad(['home'], () => rpc('home_summary'), { tables: TABLES, refetchInterval: 300000 })
  const notice = useLoad(['pinned'], () => get(from('team_notices').select('body').eq('pinned', true).is('hidden_at', null).limit(1)))

  // There is no server timer on this plan, so the first manager, admin or
  // owner to open the app each day runs the check, if it is switched on.
  const due = query.data?.dailyCheckDue
  const ran = useRef(false)
  useEffect(() => {
    if (!due || ran.current) return
    ran.current = true
    rpc('run_daily_check', { p_dry_run: false }).then(() => query.refetch()).catch(() => {})
  }, [due, query])

  return (
    <div className="pb-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-4 pb-3 pt-5 md:px-6">
        <div>
          <p className="text-sm text-slate-600">{weekday()}, {fmtDate(todayIST())}</p>
          <h1 className="font-display text-3xl font-semibold leading-tight text-brand-600">Good {greeting()}, {member.name.split(' ')[0]}</h1>
        </div>
        <div className="flex w-full gap-2 sm:w-auto">{(ACTIONS[role] || OFFICE).map(([l, to], i) => <Button key={to} as={Link} to={to} size="sm" variant={role === 'sales' && !i ? 'primary' : 'outline'} className="flex-1 whitespace-nowrap">{l}</Button>)}</div>
      </div>
      <Loaded query={query}>{(d) => (
        <div className="space-y-4 px-4 md:px-6">
          {notice.data?.[0] && <Link to="/team-board" className="flex items-start gap-3 rounded-lg border border-gold bg-white p-4 text-sm text-slate-800"><Megaphone aria-hidden="true" className="h-5 w-5 shrink-0 text-brand-600" /><span className="min-w-0 break-words">{notice.data[0].body}</span></Link>}
          {can('orders.pack') && <Dispatch d={d} />}
          {can('customers.view') && !can('approvals.admin')
            ? <div className={`grid gap-4 ${can('orders.pack') ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>{can('orders.pack') && <Attention d={d} can={can} taskPanel />}<MyWork /></div>
            : <div className="grid gap-4 lg:grid-cols-2"><Attention d={d} can={can} stockPanel /><LowStock /></div>}
          {can('reports.view') ? <Business can={can} d={d} /> : <Recent />}
        </div>
      )}</Loaded>
    </div>
  )
}

const weekday = () => new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'Asia/Kolkata' }).format(new Date())
function greeting() {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'
}
