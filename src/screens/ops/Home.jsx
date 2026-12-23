import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { from, get, rpc } from '../../db/ops.js'
import { useLoad, Loaded, Stat, Section, TextLink } from '../../components/blocks.jsx'
import { Button, Card } from '../../components/ui.jsx'
import { fmtDate, inr, num, todayIST } from '../../lib/format.js'

const TABLES = ['shopify_sync_ping', 'approvals', 'returns', 'followup_tasks', 'invoices']

// Every tile: [label, value, link, warn when above zero]
function tilesFor(role, d) {
  const pack = [['Orders to pack', d.toPack, '/pack'], ['Waiting over 24 hours', d.overdue, '/pack?show=overdue', 'danger']]
  const returnsToInspect = ['Returns to receive or inspect', d.returnsToInspect, '/returns', 'warn']
  const low = ['Low stock', d.lowStock, '/products?filter=low-stock', 'warn']
  const stale = ['Parcels with no recent update', d.stale, '/orders?view=stale', 'warn']
  const due = ['Follow-ups due', d.followupsDue, '/follow-ups', 'warn']
  const approvals = ['Approvals waiting', d.approvals, '/approvals', 'warn']
  if (role === 'operations') return [...pack, ['Ready for handover', d.packed, '/dispatch'], ['Packed without tracking', d.noTracking, '/dispatch', 'warn'], ['Open manifests', d.openManifests, '/dispatch'], returnsToInspect, low]
  if (role === 'sales') return [['My follow-ups due', d.followupsDue, '/follow-ups', 'warn'], ['Overdue', d.followupsOverdue, '/follow-ups', 'danger']]
  if (role === 'manager') return [due, approvals, ['Payments not captured (30 days)', d.uncaptured, '/orders?payment=Not captured', 'warn'], ['On hold', d.onHold, '/orders?status=On hold', 'warn'], stale, pack[1], pack[0], returnsToInspect]
  return [approvals, pack[1], pack[0], stale, low, ['Near or past expiry', d.nearExpiry, '/batches?show=expiring', 'warn'], ['Returns this week', d.returnsWeek, '/returns'], ['Payments not captured (30 days)', d.uncaptured, '/orders?payment=Not captured', 'warn'], due]
}

const ACTIONS = {
  operations: [['Start packing', '/pack'], ['Handover', '/dispatch'], ['Receive a return', '/returns/new'], ['Count stock', '/counts']],
  sales: [['New direct order', '/direct-orders/new'], ['My tasks', '/follow-ups']],
  manager: [['New direct order', '/direct-orders/new'], ['Follow-ups', '/follow-ups'], ['Open a return', '/returns/new']],
}

export default function Home() {
  const { member } = useTeamMember()
  const query = useLoad(['home'], () => rpc('home_summary'), { tables: TABLES, refetchInterval: 300000 })
  const mine = useLoad(['my-followups'], () => get(from('followup_tasks').select('*').eq('status', 'open').lte('due_date', todayIST()).order('due_date').limit(5)), { enabled: ['manager', 'sales'].includes(member.accessRole) })
  const drafts = useLoad(['my-drafts'], () => get(from('invoices').select('id, customer_name_snapshot, created_at').eq('status', 'draft').order('created_at', { ascending: false }).limit(5)), { enabled: ['manager', 'sales'].includes(member.accessRole) })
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
    <div>
      <div className="px-4 pb-2 pt-4">
        <h1 className="font-display text-2xl font-semibold text-brand-600">Good {greeting()}, {member.name.split(' ')[0]}</h1>
        <p className="text-sm text-slate-600">{fmtDate(todayIST())}</p>
      </div>
      <Loaded query={query}>{(d) => (
        <div className="space-y-6 px-4 py-2">
          {notice.data?.[0] && <Link to="/team-board" className="block rounded-lg border-l-4 border-gold bg-white p-4 text-sm text-slate-800">{notice.data[0].body}</Link>}
          {ACTIONS[member.accessRole] && <div className="grid grid-cols-2 gap-2 sm:flex">{ACTIONS[member.accessRole].map(([l, to], i) => <Button key={to} as={Link} to={to} variant={i ? 'outline' : 'primary'} className="whitespace-nowrap">{l}</Button>)}</div>}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {tilesFor(member.accessRole, d).map(([label, value, to, tone]) => (
              <Link key={label} to={to} className="rounded-lg hover:ring-2 hover:ring-brand-100"><Stat label={label} value={num(value)} tone={value > 0 ? tone : undefined} /></Link>
            ))}
          </div>
          {d.salesToday && (
            <Section title="Today by channel" right={<Link to="/reports" className={`text-sm ${TextLink}`}>Reports</Link>}>
              <Card className="!p-0 divide-y divide-slate-100">
                {d.salesToday.map((s) => (
                  <div key={s.channel} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                    <span className="min-w-0 text-slate-800">{s.channel}</span>
                    <span className="shrink-0 text-right"><strong>{num(s.orders)}</strong> orders{s.amount != null && <span className="ml-3 inline-block min-w-20 font-semibold">{inr(s.amount)}</span>}</span>
                  </div>
                ))}
              </Card>
              <p className="mt-1 text-xs text-slate-500">Each company and channel is shown on its own. Amounts are never added together.</p>
            </Section>
          )}
          {mine.data?.length > 0 && (
            <Section title="Due today" right={<Link to="/follow-ups" className={`text-sm ${TextLink}`}>All follow-ups</Link>}>
              <Card className="!p-0 divide-y divide-slate-100">{mine.data.map((t) => <Link key={t.id} to="/follow-ups" className="block px-4 py-3 text-sm hover:bg-brand-50"><span className="block font-semibold text-slate-800">{t.title}</span><span className="text-slate-600">{[t.customer_name, t.order_label].filter(Boolean).join(' · ')}</span></Link>)}</Card>
            </Section>
          )}
          {drafts.data?.length > 0 && (
            <Section title="Direct orders not confirmed yet">
              <Card className="!p-0 divide-y divide-slate-100">{drafts.data.map((t) => <Link key={t.id} to={`/direct-orders/${t.id}`} className="flex justify-between px-4 py-3 text-sm hover:bg-brand-50"><span className="font-semibold text-slate-800">{t.customer_name_snapshot}</span><span className="text-slate-600">{fmtDate(t.created_at)}</span></Link>)}</Card>
            </Section>
          )}
        </div>
      )}</Loaded>
    </div>
  )
}

function greeting() {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'
}
