import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Boxes, Check, ChevronRight, CircleCheck, ClipboardList, Clock, CreditCard, Megaphone, MessageCircle, PackageCheck, Phone, PhoneCall, Plus, ScanLine, TriangleAlert, Truck, Undo2 } from 'lucide-react'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { from, get, getAll, rpc } from '../../db/ops.js'
import { useLoad, Loaded, TextLink } from '../../components/blocks.jsx'
import { WhatsAppSheet } from '../../components/CustomerTools.jsx'
import { Badge, Card, Skeleton, StatusBadge } from '../../components/ui.jsx'
import { ago, fmtDate, greeting, inr, num, todayIST, todayLong } from '../../lib/format.js'
import { normPhone } from '../../lib/phone.js'
import { orderLink } from './Orders.jsx'

const TABLES = ['shopify_sync_ping', 'approvals', 'returns', 'followup_tasks', 'invoices']
const ORDERS = ['shopify_sync_ping', 'invoices', 'order_requests']
const PAID = ['Paid', 'Not captured', 'Part refunded']
const DAY = 864e5
const dayOf = (v) => new Date(new Date(v).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10)
const startOf = (day) => new Date(`${day}T00:00:00+05:30`)
const hours = (v) => Math.floor((Date.now() - new Date(v)) / 3600e3)
const age = (v) => { const h = hours(v); return h < 1 ? 'New' : h < 48 ? `${h} h old` : `${Math.floor(h / 24)} days old` }
const lakh = (n) => (n >= 1e7 ? `₹${+(n / 1e7).toFixed(2)}Cr` : n >= 1e5 ? `₹${+(n / 1e5).toFixed(1)}L` : inr(n, 0))
const weekday = (day) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(`${day}T12:00:00+05:30`))

const TINT = {
  warn: 'bg-warn-50 text-warn-700', danger: 'bg-danger-50 text-danger-700', info: 'bg-info-50 text-info-700',
  ok: 'bg-ok-50 text-ok-700', slate: 'bg-[#e7e4d6] text-slate-700',
}
const Title = ({ children, right }) => <div className="mb-2 flex min-h-6 items-baseline justify-between gap-3"><h2 className="text-[15px] font-bold text-slate-900">{children}</h2>{right}</div>
const Quiet = ({ children }) => <Card className="text-sm text-slate-600">{children}</Card>
const Fail = ({ query }) => <Quiet>This could not be loaded. <button type="button" className={TextLink} onClick={() => query.refetch()}>Try again</button></Quiet>
const line = 'flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-3.5 py-3'

// Loading and error states of one part, so a slow part never hides the rest.
function Part({ query, height = 'h-40', children }) {
  if (query.data !== undefined) return children(query.data)
  return query.error ? <Fail query={query} /> : <Skeleton className={`${height} !rounded-2xl`} />
}

// ---------- shared: one line for each thing that needs a person ----------
function Attention({ d, skip = [], title = 'Needs your attention', extra }) {
  const { can } = useTeamMember()
  const counts = useLoad(['last-counts'], () => get(from('daily_order_counts').select('order_date').gt('order_count', 0).neq('channel', 'Direct').order('order_date', { ascending: false }).limit(1)), { enabled: can('counts.edit') })
  const lastCount = counts.data?.[0]?.order_date
  const stale = counts.data && (!lastCount || lastCount < todayIST(-2))
  const s = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`
  const list = [
    ['approvals', d.approvals, s(d.approvals, 'approval') + ' waiting', 'Decide', '/approvals', Check, 'warn'],
    ['overdue', d.overdue, s(d.overdue, 'order') + ' overdue to pack', 'Over 24 hours', '/pack?show=overdue', PackageCheck, 'danger'],
    ['toPack', d.toPack, s(d.toPack, 'order') + ' to pack', 'Open queue', '/pack', PackageCheck, 'info'],
    ['uncaptured', d.uncaptured, s(d.uncaptured, 'payment') + ' not captured', 'In Shopify', '/orders?payment=Not captured', CreditCard, 'warn'],
    ['stale', d.stale, s(d.stale, 'parcel') + ' delayed', 'No update', '/orders?view=stale', Truck, 'danger'],
    ['onHold', d.onHold, s(d.onHold, 'order') + ' on hold', '', '/pack?show=blocked', ClipboardList, 'info'],
    ['noTracking', d.noTracking, s(d.noTracking, 'packed order') + ' without tracking', '', '/dispatch', Truck, 'warn'],
    ['lowStock', d.lowStock, s(d.lowStock, 'product') + ' low on stock', 'Reorder', '/products?filter=low-stock', TriangleAlert, 'danger'],
    ['nearExpiry', d.nearExpiry, s(d.nearExpiry, 'batch', 'batches') + ' near expiry', 'Sell first', '/batches?show=expiring', Clock, 'info'],
    ['returns', d.returnsToInspect, s(d.returnsToInspect, 'return') + ' to inspect', '', '/returns', Undo2, 'info'],
    ['followups', d.followupsDue, s(d.followupsDue, 'follow-up') + ' due', d.followupsOverdue ? `${num(d.followupsOverdue)} overdue` : 'Today', '/follow-ups', PhoneCall, d.followupsOverdue ? 'danger' : 'info'],
    ['counts', stale ? 1 : 0, 'Marketplace counts missing', lastCount ? `Since ${fmtDate(lastCount)}` : '', '/daily-orders', ClipboardList, 'warn'],
  ].filter(([key, n]) => n > 0 && !skip.includes(key))
  if (!list.length) return extra ? null : <section><Title>{title}</Title><p className={`${line} text-sm font-semibold text-ok-700`}><CircleCheck aria-hidden="true" className="h-5 w-5" />Nothing is waiting. You are up to date.</p></section>
  return (
    <section>
      <Title>{title}</Title>
      <div className="space-y-2">{list.map(([key, , text, sub, to, Icon, tone]) => (
        <Link key={key} to={to} className="flex min-h-14 items-center gap-3 rounded-[14px] border border-slate-200 bg-white px-3.5 py-2 hover:bg-brand-50">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] ${TINT[tone]}`}><Icon aria-hidden="true" className="h-5 w-5" /></span>
          <span className="min-w-0 flex-1 text-[15px] font-semibold leading-tight text-slate-900">{text}</span>
          {sub && <span className="shrink-0 text-right text-[13px] text-slate-500">{sub}</span>}
          <ChevronRight aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-slate-500" />
        </Link>
      ))}</div>
    </section>
  )
}

const Tiles = ({ list }) => (
  <div className="grid grid-cols-2 gap-2.5">{list.map(([label, value, to, tone]) => (
    <Link key={label} to={to} className={`flex min-h-16 items-center gap-2.5 rounded-[14px] px-3.5 py-3 hover:opacity-90 ${TINT[tone]}`}><span className="text-[26px] font-bold leading-none">{value == null ? '–' : num(value)}</span><span className="text-sm font-semibold leading-tight">{label}</span></Link>
  ))}</div>
)

// ---------- owner and admin ----------
function SalesToday({ d }) {
  const [at, setAt] = useState(6)
  const today = todayIST()
  const query = useLoad(['home-sales', today], () => {
    const month = startOf(`${today.slice(0, 8)}01`), week = startOf(todayIST(-6))
    return getAll(() => from('orders_view').select('id, created_at, total').eq('channel', 'shopify').neq('status', 'Cancelled').in('payment', PAID).gte('created_at', new Date(Math.min(month, week)).toISOString()).order('created_at').order('id'))
  }, { tables: ['shopify_sync_ping'] })
  const direct = (d.salesToday || []).filter((s) => s.channel !== 'Shopify' && s.amount != null && s.orders > 0)
  return (
    <section aria-label="Shopify sales" className="rounded-3xl bg-brand-600 p-5 text-white">
      {!query.data ? (query.error ? <p className="text-sm">Sales could not be loaded. <button type="button" className="tap font-semibold text-gold underline" onClick={() => query.refetch()}>Try again</button></p> : <div className="h-72" aria-label="Loading" />) : (() => {
        const sum = (l) => l.reduce((t, r) => t + Number(r.total || 0), 0)
        const days = Array.from({ length: 7 }, (_, i) => { const day = todayIST(i - 6), rows = query.data.filter((r) => dayOf(r.created_at) === day); return { day, orders: rows.length, sales: sum(rows) } })
        const cur = days[at]
        const max = Math.max(1, ...days.map((x) => x.sales))
        // Yesterday up to this time, so a morning is not compared with a whole day.
        const now = Date.now(), yStart = startOf(todayIST(-1)).getTime()
        const before = sum(query.data.filter((r) => { const t = new Date(r.created_at).getTime(); return t >= yStart && t <= now - DAY }))
        const change = at === 6 && before ? Math.round(((cur.sales - before) / before) * 100) : null
        const month = sum(query.data.filter((r) => dayOf(r.created_at).slice(0, 7) === today.slice(0, 7)))
        return (
          <div className="space-y-3.5">
            <div className="flex min-h-7 items-center justify-between gap-2"><h2 className="text-[13px] uppercase tracking-[0.06em] text-[#d9cfa8]">Shopify sales {at === 6 ? 'today' : fmtDate(cur.day)}</h2>{change != null && <span className={`whitespace-nowrap rounded-xl px-2.5 py-1 text-[13px] font-semibold ${change < 0 ? 'bg-[#f9dda6] text-[#6b3f00]' : 'bg-[#2e5a28] text-[#bfe8b8]'}`}>{change > 0 && '+'}{change}% vs yesterday</span>}</div>
            <p aria-live="polite" className="font-display text-[44px] font-semibold leading-none">{inr(cur.sales, 0)}</p>
            <div role="group" aria-label="Sales on the last seven days" className="flex gap-2.5">
              {days.map((x, i) => (
                <button key={x.day} type="button" aria-pressed={at === i} aria-label={`${fmtDate(x.day)}: ${inr(x.sales, 0)}, ${x.orders} orders`} onClick={() => setAt(i)} className="group flex min-w-0 flex-1 flex-col items-center gap-1.5">
                  <span className="flex h-20 w-full items-end"><span className={`w-full rounded-md ${at === i ? 'bg-gold' : 'bg-[#4f7f47] group-hover:bg-[#659a5b]'}`} style={{ height: `${Math.max(3, (x.sales / max) * 100)}%` }} /></span>
                  <span className={`text-xs ${at === i ? 'font-semibold text-gold' : 'text-[#bfc9b5]'}`}>{i === 6 ? 'Today' : weekday(x.day)}</span>
                </button>
              ))}
            </div>
            <dl className="grid grid-cols-3 gap-2.5 border-t border-[#34502f] pt-3 text-[13px]">{[['Orders', num(cur.orders)], ['Average order', cur.orders ? inr(cur.sales / cur.orders, 0) : '–'], ['Month so far', lakh(month)]].map(([k, v]) => <div key={k}><dt className="text-[#bfc9b5]">{k}</dt><dd className="text-lg font-bold">{v}</dd></div>)}</dl>
            {direct.length > 0 && <p className="border-t border-[#34502f] pt-3 text-[13px] text-[#d9cfa8]">Direct today, on its own: {direct.map((s) => `${s.channel.replace('Direct: ', '')} ${inr(s.amount, 0)}`).join(' · ')}</p>}
          </div>
        )
      })()}
    </section>
  )
}

const SHARE = ['#1e3a1a', '#c9a84c', '#6e8b5e', '#c9c2ac']
function ChannelShare({ report }) {
  return (
    <Part query={report} height="h-28">{(r) => {
      const all = r.channels.map((c) => [c.channel.replace('Direct: ', 'Direct, '), Number(c.orders)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
      const list = all.length > 4 ? [...all.slice(0, 3), ['Others', all.slice(3).reduce((t, [, n]) => t + n, 0)]] : all
      const total = list.reduce((t, [, n]) => t + n, 0)
      return (
        <Card className="space-y-3">
          <div className="flex items-center justify-between"><h2 className="text-[15px] font-bold">Orders by channel</h2><span className="text-[13px] text-slate-500">Last 7 days</span></div>
          {!total ? <p className="text-sm text-slate-600">No orders in the last 7 days.</p> : <>
            <div aria-hidden="true" className="flex h-3 gap-0.5 overflow-hidden rounded-md">{list.map(([name, n], i) => <span key={name} style={{ flex: n, background: SHARE[i] }} />)}</div>
            <ul className="flex flex-wrap gap-x-4 gap-y-2 text-[13px] text-slate-700">{list.map(([name, n], i) => <li key={name} className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px]" style={{ background: SHARE[i] }} />{name} <strong>{Math.round((n / total) * 100)}%</strong><span className="text-slate-500">({num(n)})</span></li>)}</ul>
          </>}
          <p className="text-xs text-slate-500">Share of orders. Marketplaces use the counts your team enters.</p>
        </Card>
      )
    }}</Part>
  )
}

function Numbers({ d, report }) {
  const { can } = useTeamMember()
  const cost = can('cost.view')
  const margin = useLoad(['home-stock-value'], () => rpc('report_margin', { p_from: todayIST(), p_to: todayIST() }), { enabled: cost, staleTime: 300000 })
  const sent = report.data?.dispatch
  const rate = sent?.dispatched ? Math.round((sent.within24 / sent.dispatched) * 100) : null
  const tiles = [
    ['To pack', num(d.toPack), d.overdue ? `${num(d.overdue)} overdue` : 'None overdue', d.overdue ? 'warn' : 'ok', '/pack'],
    ['Dispatched in 24 h', rate == null ? '–' : `${rate}%`, rate == null ? 'None sent in 7 days' : 'Last 7 days', rate == null ? 'slate' : rate >= 95 ? 'ok' : 'warn', '/reports'],
    ['Returns this week', num(d.returnsWeek), d.returnsToInspect ? `${num(d.returnsToInspect)} to inspect` : 'None to inspect', d.returnsToInspect ? 'info' : 'slate', '/returns'],
    cost ? ['Stock value', margin.data ? lakh(margin.data.stockValue) : '–', margin.data?.withoutCost ? `${num(margin.data.withoutCost)} have no cost` : 'At cost', 'slate', '/reports']
      : ['Packed, not sent', num(d.packed), d.noTracking ? `${num(d.noTracking)} no tracking` : 'All have tracking', d.noTracking ? 'warn' : 'slate', '/dispatch'],
  ]
  return <div className="grid grid-cols-2 gap-3">{tiles.map(([label, value, sub, tone, to]) => <Link key={label} to={to} className="flex min-w-0 flex-col gap-1.5 rounded-2xl border border-slate-200 bg-white p-3.5 hover:bg-brand-50"><span className="text-[13px] text-slate-500">{label}</span><span className="text-[28px] font-bold leading-tight text-slate-900">{value}</span><Badge tone={tone} className="max-w-full self-start !whitespace-normal !text-xs">{sub}</Badge></Link>)}</div>
}

function OwnerHome({ d }) {
  const report = useLoad(['home-report', 7], () => rpc('report_business', { p_from: todayIST(-6), p_to: todayIST() }))
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:gap-6">
      <div className="space-y-4"><SalesToday d={d} /><ChannelShare report={report} /></div>
      <div className="space-y-4"><Numbers d={d} report={report} /><Attention d={d} skip={['overdue', 'toPack', 'returns']} /></div>
    </div>
  )
}

// ---------- manager and sales ----------
const AddOrder = () => (
  <Link to="/direct-orders/new" className="flex min-h-[72px] items-center gap-3.5 rounded-[18px] bg-brand-600 px-4 py-3 text-white hover:bg-brand-700">
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-gold text-brand-600"><Plus aria-hidden="true" strokeWidth={2.6} className="h-6 w-6" /></span>
    <span className="flex-1"><span className="block text-[17px] font-bold">Add direct order</span><span className="block text-[13px] text-[#c9d3bf]">WhatsApp, phone or walk-in</span></span>
    <ChevronRight aria-hidden="true" className="h-5 w-5 text-gold" />
  </Link>
)
const act = 'tap flex shrink-0 items-center justify-center rounded-xl px-3.5 text-sm font-semibold'
const solid = `${act} bg-brand-600 text-white hover:bg-brand-700`, hollow = `${act} border-[1.5px] border-brand-600 bg-white text-brand-600 hover:bg-brand-50`

function NeedWork({ d }) {
  const { member } = useTeamMember()
  const staleDays = member.settings?.stale_days || 5
  const query = useLoad(['home-work', staleDays], async () => {
    const pick = () => from('orders_view').select('*').order('created_at').order('id')
    const [pay, stale, hold, address] = await Promise.all([
      getAll(() => pick().eq('status', 'Payment pending')),
      get(pick().in('status', ['Dispatched', 'In transit']).lt('status_at', new Date(Date.now() - staleDays * DAY).toISOString()).gt('status_at', new Date(Date.now() - 30 * DAY).toISOString()).limit(3)),
      get(pick().eq('status', 'On hold').limit(3)),
      getAll(() => from('order_requests').select('id, reason, shopify_order_id, invoice_id').eq('kind', 'address_change').eq('status', 'open').order('created_at').order('id')),
    ])
    const ids = address.slice(0, 3).map((a) => a.shopify_order_id || a.invoice_id)
    const orders = ids.length ? await get(from('orders_view').select('*').in('id', ids)) : []
    return { pay, stale, hold, address, orders }
  }, { tables: ORDERS })
  const q = query.data
  const first = q && [
    ...q.pay.slice(0, 2).map((o) => ({ o, tag: 'Payment pending', tone: 'warn', sub: [o.customer_name, o.total != null && inr(o.total, 0), ago(o.created_at)], call: true })),
    ...q.stale.slice(0, 2).map((o) => ({ o, tag: `No update for ${Math.floor(hours(o.status_at) / 24)} days`, tone: 'danger', sub: [o.customer_name, o.courier_name], button: 'Update' })),
    ...q.address.slice(0, 1).map((a) => ({ o: q.orders.find((o) => o.id === (a.shopify_order_id || a.invoice_id)), tag: 'Address change', tone: 'slate', sub: [a.reason], button: 'Fix' })).filter((x) => x.o),
    ...q.hold.slice(0, 1).map((o) => ({ o, tag: 'On hold', tone: 'info', sub: [o.customer_name, ago(o.created_at)], button: 'Open' })),
  ].slice(0, 4)
  return (
    <>
      <section><Title>Orders that need work</Title><Tiles list={[['Payment pending', q?.pay.length, '/orders?status=Payment pending', 'warn'], ['On hold', d.onHold, '/orders?status=On hold', 'info'], ['Delivery delayed', d.stale, '/orders?view=stale', 'danger'], ['Address change', q?.address.length, q?.orders[0] ? orderLink(q.orders[0]) : '/orders', 'slate']]} /></section>
      {query.error && !q ? <Fail query={query} /> : first?.length > 0 && (
        <section>
          <Title right={<Link to="/orders" className="tap -my-3 flex items-center text-[13px] font-semibold text-brand-600">See all</Link>}>Work these first</Title>
          <div className="space-y-2">{first.map(({ o, tag, tone, sub, call, button }) => {
            const phone = call && normPhone(o.customer_phone)
            return (
              <div key={tag + o.id} className={line}>
                <Link to={orderLink(o)} className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-x-2 gap-y-1"><strong className="text-[15px]">{o.label}</strong><Badge tone={tone} className="!text-xs">{tag}</Badge></span><span className="mt-1 block truncate text-[13px] text-slate-500">{sub.filter(Boolean).join(' · ') || 'No name'}</span></Link>
                {phone ? <a href={`tel:+91${phone}`} aria-label={`Call about ${o.label}`} className={solid}>Call</a> : <Link to={orderLink(o)} aria-label={`${button || 'Open'} ${o.label}`} className={hollow}>{button || 'Open'}</Link>}
              </div>
            )
          })}</div>
        </section>
      )}
    </>
  )
}

function FollowUpsDue({ d }) {
  const [wa, setWa] = useState(null)
  const query = useLoad(['my-followups'], () => get(from('followup_tasks').select('*').eq('status', 'open').lte('due_date', todayIST()).order('due_date').order('id').limit(4)), { tables: ['followup_tasks'] })
  return (
    <section>
      <Title right={<Link to="/follow-ups" className="tap -my-3 flex items-center text-[13px] font-semibold text-brand-600">{d.followupsDue ? `${num(d.followupsDue)} left` : 'All follow-ups'}</Link>}>Follow-ups due today</Title>
      <Part query={query} height="h-28">{(l) => (!l.length ? <Quiet>No follow-ups are due today.</Quiet> : <div className="space-y-2">{l.map((t) => (
        <div key={t.id} className={line}>
          <Link to="/follow-ups" className="min-w-0 flex-1"><span className="block truncate text-[15px] font-bold text-slate-900">{t.customer_name || t.title}</span><span className="mt-0.5 block truncate text-[13px] text-slate-500">{t.due_date < todayIST() && <span className="font-semibold text-danger-700">Due {fmtDate(t.due_date)} · </span>}{[t.customer_name && t.title, t.order_label].filter(Boolean).join(' · ')}</span></Link>
          {t.phone_key && <><button type="button" aria-label={`WhatsApp ${t.customer_name}`} onClick={() => setWa(t)} className="tap flex shrink-0 items-center justify-center rounded-xl bg-ok-50 text-ok-700"><MessageCircle className="h-[22px] w-[22px]" /></button><a href={`tel:+91${t.phone_key}`} aria-label={`Call ${t.customer_name}`} className="tap flex shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white"><Phone className="h-5 w-5" /></a></>}
        </div>
      ))}</div>)}</Part>
      <WhatsAppSheet key={wa?.id} open={Boolean(wa)} onClose={() => setWa(null)} phoneKey={wa?.phone_key} vars={{ name: wa?.customer_name, order: wa?.order_label }} />
    </section>
  )
}

function ManagerHome({ d }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:gap-6">
      <div className="space-y-4"><AddOrder /><NeedWork d={d} /></div>
      <div className="space-y-4"><FollowUpsDue d={d} /><Attention d={d} title="Also waiting" skip={['onHold', 'stale', 'followups', 'overdue']} extra /></div>
    </div>
  )
}

function SalesHome({ d }) {
  const drafts = useLoad(['my-drafts'], () => get(from('invoices').select('id, customer_name_snapshot, created_at').eq('status', 'draft').order('created_at', { ascending: false }).limit(4)), { tables: ['invoices'] })
  const recent = useLoad(['home-recent'], () => get(from('orders_view').select('*').order('created_at', { ascending: false }).order('id').limit(5)), { tables: ORDERS })
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:gap-6">
      <div className="space-y-4"><AddOrder /><FollowUpsDue d={d} /></div>
      <div className="space-y-4">
        <section><Title right={<Link to="/direct-orders" className="tap -my-3 flex items-center text-[13px] font-semibold text-brand-600">See all</Link>}>Draft direct orders</Title><Part query={drafts} height="h-20">{(l) => (l.length ? <div className="space-y-2">{l.map((t) => <Link key={t.id} to={`/direct-orders/${t.id}`} className={`${line} min-h-14 hover:bg-brand-50`}><span className="min-w-0 flex-1 truncate text-[15px] font-bold">{t.customer_name_snapshot}</span><span className="text-[13px] text-slate-500">{fmtDate(t.created_at)}</span><ChevronRight aria-hidden="true" className="h-[18px] w-[18px] text-slate-500" /></Link>)}</div> : <Quiet>No drafts are waiting.</Quiet>)}</Part></section>
        <section><Title right={<Link to="/orders" className="tap -my-3 flex items-center text-[13px] font-semibold text-brand-600">See all</Link>}>Latest orders</Title><Part query={recent}>{(l) => (l.length ? <div className="space-y-2">{l.map((o) => <Link key={o.id} to={orderLink(o)} className={`${line} hover:bg-brand-50`}><span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><strong className="text-[15px]">{o.label}</strong><StatusBadge kind="order" value={o.status} className="!text-xs" /></span><span className="mt-1 block truncate text-[13px] text-slate-500">{o.customer_name || 'No name'} · {ago(o.created_at)}</span></span><ChevronRight aria-hidden="true" className="h-[18px] w-[18px] text-slate-500" /></Link>)}</div> : <Quiet>No orders yet.</Quiet>)}</Part></section>
      </div>
    </div>
  )
}

// ---------- operations ----------
const TOOLS = [['Stock', '/stock-move', Boxes], ['Scan', '/scan', ScanLine], ['Returns', '/returns', Undo2], ['Dispatch', '/dispatch', Truck]]
function OperationsHome({ d }) {
  const packed = useLoad(['home-packed', todayIST()], () => getAll(() => from('pack_checks').select('id').gte('at', startOf(todayIST()).toISOString()).order('id')).then((r) => r.length), { tables: ORDERS })
  const next = useLoad(['home-next'], async () => {
    const orders = await get(from('pack_orders_view').select('*').eq('stage', 'to_pack').eq('on_hold', false).eq('payment_problem', false).order('created_at').order('id').limit(4))
    const items = orders.length ? await get(from('pack_items_view').select('order_id, quantity').in('order_id', orders.map((o) => o.id))) : []
    return orders.map((o) => ({ ...o, items: items.filter((i) => i.order_id === o.id).reduce((s, i) => s + Number(i.quantity), 0) }))
  }, { tables: ORDERS })
  const total = (packed.data || 0) + d.toPack
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:gap-6">
      <div className="space-y-4">
        <section aria-label="Packing" className="space-y-3 rounded-3xl bg-brand-600 px-5 py-[18px] text-white">
          <div className="flex items-end justify-between gap-2">
            <div><h2 className="text-[13px] uppercase tracking-[0.06em] text-[#d9cfa8]">To pack today</h2><p className="mt-1 flex items-baseline gap-2"><span className="font-display text-[52px] font-semibold leading-none">{num(d.toPack)}</span><span className="text-sm text-[#bfc9b5]">{d.toPack === 1 ? 'order' : 'orders'} left</span></p></div>
            {d.overdue > 0 && <Link to="/pack?show=overdue" className="mb-1.5 rounded-xl bg-[#f9dda6] px-2.5 py-1.5 text-[13px] font-semibold text-[#6b3f00]">{num(d.overdue)} overdue</Link>}
          </div>
          {packed.data != null && total > 0 && <div><div aria-hidden="true" className="h-2 overflow-hidden rounded bg-[#34502f]"><div className="h-full rounded bg-gold" style={{ width: `${(packed.data / total) * 100}%` }} /></div><p className="mt-1.5 flex justify-between text-xs text-[#bfc9b5]"><span>{num(packed.data)} packed today</span><span>{num(total)} in all</span></p></div>}
          {d.toPack > 0 ? <Link to={next.data?.[0] ? `/pack/${next.data[0].channel}/${next.data[0].id}` : '/pack'} className="flex min-h-[52px] items-center justify-center gap-2 rounded-[14px] bg-gold font-bold text-brand-600 hover:bg-[#d8b95f]"><ScanLine aria-hidden="true" className="h-[22px] w-[22px]" />Start packing</Link> : <p className="flex items-center gap-2 text-sm font-semibold text-[#bfe8b8]"><CircleCheck aria-hidden="true" className="h-5 w-5" />Everything is packed.</p>}
        </section>
        <nav aria-label="Quick tools" className="grid grid-cols-4 gap-2.5">{TOOLS.map(([label, to, Icon]) => <Link key={to} to={to} className="flex min-h-[88px] flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white text-[13px] font-semibold hover:bg-brand-50"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><Icon aria-hidden="true" className="h-[22px] w-[22px]" /></span>{label}</Link>)}</nav>
      </div>
      <div className="space-y-4">
        <section>
          <Title right={<Link to="/pack" className="tap -my-3 flex items-center gap-1 text-[13px] font-semibold text-brand-600">Oldest first<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>}>Pack next</Title>
          <Part query={next}>{(l) => (l.length ? <div className="space-y-2">{l.map((o) => {
            const late = hours(o.created_at) >= 24
            return <Link key={o.id} to={`/pack/${o.channel}/${o.id}`} className={`${line} hover:bg-brand-50`}><span aria-hidden="true" className={`w-1.5 self-stretch rounded-full ${late ? 'bg-danger-600' : 'bg-gold'}`} /><span className="min-w-0 flex-1"><span className="flex items-center gap-2"><strong className="text-[15px]">{o.label}</strong><Badge tone={late ? 'danger' : 'warn'} className="!text-xs">{age(o.created_at)}</Badge></span><span className="mt-1 block truncate text-[13px] text-slate-500">{[`${num(o.items)} item${o.items === 1 ? '' : 's'}`, o.channel === 'shopify' ? 'Shopify' : 'Direct', o.shipping_address?.city].filter(Boolean).join(' · ')}</span></span><ChevronRight aria-hidden="true" className="h-[18px] w-[18px] text-slate-500" /></Link>
          })}</div> : <Quiet>No orders are waiting. New ones appear here by themselves.</Quiet>)}</Part>
        </section>
        <Tiles list={[['Products low on stock', d.lowStock, '/products?filter=low-stock', 'danger'], ['Returns to inspect', d.returnsToInspect, '/returns', 'info']]} />
        <Attention d={d} title="Also waiting" skip={['overdue', 'toPack', 'lowStock', 'returns']} extra />
      </div>
    </div>
  )
}

const HOMES = { manager: ManagerHome, operations: OperationsHome, sales: SalesHome }

export default function Home() {
  const { member } = useTeamMember()
  const Screen = HOMES[member.accessRole] || OwnerHome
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
    <div className="pb-4 pt-3">
      <div className="hidden px-6 pb-4 pt-3 md:block"><p className="text-sm text-slate-500">{todayLong()}</p><h1 className="font-display text-3xl font-semibold leading-tight text-slate-900">Good {greeting()}, {member.name.split(' ')[0]}</h1></div>
      <Loaded query={query}>{(d) => (
        <div className="space-y-4 px-5 md:px-6">
          {notice.data?.[0] && <Link to="/team-board" className="flex items-start gap-3 rounded-2xl border border-gold bg-white p-4 text-sm text-slate-800"><Megaphone aria-hidden="true" className="h-5 w-5 shrink-0 text-brand-600" /><span className="min-w-0 break-words">{notice.data[0].body}</span></Link>}
          <Screen d={d} />
        </div>
      )}</Loaded>
    </div>
  )
}
