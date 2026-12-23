import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  Home, ClipboardList, Users, PackageCheck, Undo2, Boxes, ShoppingCart, FileText, ChartColumn, MessagesSquare,
  UserCog, Settings, Truck, ListChecks, PhoneCall, Menu, Search, Bell, CircleUser, CircleCheck, X, ScanLine,
} from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTeamMember } from '../context/TeamMemberContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { useRealtimeRefresh } from '../db/useRealtimeRefresh.js'
import { from, get, rpc } from '../db/ops.js'
import { pending, discard, flush } from '../lib/offlineQueue.js'
import { roleLabel } from '../lib/permissions.js'
import { ago } from '../lib/format.js'
import { Button, Sheet, Spinner } from './ui.jsx'

const I = {
  home: { to: '/', label: 'Home', icon: Home },
  orders: { to: '/orders', label: 'Orders', icon: ClipboardList },
  customers: { to: '/customers', label: 'Customers', icon: Users },
  followups: { to: '/follow-ups', label: 'Follow-ups', icon: PhoneCall },
  tasks: { to: '/follow-ups', label: 'My tasks', icon: ListChecks },
  packing: { to: '/pack', label: 'Packing', icon: PackageCheck },
  queue: { to: '/pack', label: 'Pack queue', icon: PackageCheck },
  dispatch: { to: '/dispatch', label: 'Dispatch', icon: Truck },
  returns: { to: '/returns', label: 'Returns', icon: Undo2 },
  stock: { to: '/inventory', label: 'Stock', icon: Boxes },
  count: { to: '/counts', label: 'Count', icon: ListChecks },
  purchasing: { to: '/purchase-orders', label: 'Purchasing', icon: ShoppingCart },
  approvals: { to: '/approvals', label: 'Approvals', icon: CircleCheck },
  invoices: { to: '/invoices', label: 'Invoices', icon: FileText },
  reports: { to: '/reports', label: 'Reports', icon: ChartColumn },
  team: { to: '/team-board', label: 'Team', icon: MessagesSquare },
  users: { to: '/users', label: 'Users', icon: UserCog },
  settings: { to: '/more', label: 'Settings', icon: Settings },
  more: { to: '/more', label: 'More', icon: Menu },
  tracking: { to: '/tracking', label: 'Tracking', icon: Truck },
  scan: { to: '/scan', label: 'Scan', icon: ScanLine },
}

// Side menu headings, and which home_summary count each item carries.
const GROUPS = [
  ['', ['home', 'approvals', 'tasks', 'followups', 'reports']],
  ['Orders', ['orders', 'customers', 'invoices']],
  ['Packing', ['queue', 'packing', 'dispatch', 'returns', 'tracking']],
  ['Stock', ['stock', 'count', 'scan', 'purchasing']],
  ['Team', ['team', 'users', 'settings', 'more']],
]
const COUNTS = { queue: 'toPack', packing: 'toPack', dispatch: 'packed', returns: 'returnsToInspect', approvals: 'approvals', followups: 'followupsDue', tasks: 'followupsDue' }

// First four go to the phone's bottom bar; the rest are under Menu there.
const OWNER = ['home', 'orders', 'approvals', 'reports', 'customers', 'followups', 'packing', 'dispatch', 'returns', 'stock', 'purchasing', 'invoices', 'team', 'users', 'settings']
const MENUS = {
  owner: OWNER,
  admin: OWNER,
  manager: ['home', 'orders', 'followups', 'returns', 'customers', 'approvals', 'packing', 'dispatch', 'stock', 'invoices', 'reports', 'team', 'more'],
  operations: ['home', 'queue', 'dispatch', 'returns', 'stock', 'count', 'orders', 'purchasing', 'team', 'more'],
  sales: ['home', 'tasks', 'orders', 'customers', 'invoices', 'stock', 'team', 'more'],
}
// Before the operations SQL is applied: the menu the app has always had.
const LEGACY = ['home', 'orders', 'tracking', 'stock', 'scan', 'purchasing', 'team', 'more']

function menuFor(member) {
  if (member.opsLevel >= 3) return MENUS[member.accessRole]
  const keys = member.opsLevel >= 1 && ['owner', 'admin'].includes(member.accessRole) ? [...LEGACY.slice(0, -1), 'users', 'more'] : LEGACY
  return keys
}

function useDismiss(open, close) {
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => { if (!ref.current?.contains(e.target)) close() }
    const onKey = (e) => { if (e.key === 'Escape') close() }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open, close])
  return ref
}

const SEARCH_LINK = {
  shopify: (id) => `/shopify-orders/${id}`, direct: (id) => `/direct-orders/${id}`,
  product: (id) => `/products/${id}`, customer: (id) => `/customers/${id}`,
}
const KIND = { shopify: 'Order', direct: 'Direct order', product: 'Product', customer: 'Customer' }

function GlobalSearch() {
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const ref = useDismiss(open, close)
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250)
    return () => clearTimeout(t)
  }, [text])
  const { data, isFetching, error } = useQuery({ queryKey: ['search', q], queryFn: () => rpc('global_search', { p_query: q }), enabled: q.length > 1 })
  const go = (r) => { setOpen(false); setText(''); navigate(SEARCH_LINK[r.kind](r.id)) }
  return (
    <div ref={ref} className="relative min-w-0 flex-1">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
      <input
        type="search" aria-label="Search orders, phone, name, tracking number or SKU" placeholder="Search order, phone, name, AWB, SKU"
        className="tap w-full max-w-xl rounded-lg border border-slate-300 bg-white pl-10 pr-3 text-base outline-none placeholder:text-slate-400 focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
        value={text} onChange={(e) => { setText(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === 'Enter' && q === text.trim() && data?.[0]) go(data[0]) }}
      />
      {open && q.length > 1 && (
        <div className="fixed inset-x-3 top-16 z-40 max-h-[70vh] overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg md:absolute md:inset-x-0 md:top-full md:mt-1 md:max-w-xl">
          {error ? <p className="p-4 text-sm text-danger-700">{error.message}</p>
            : !data ? <p className="p-4 text-sm text-slate-500">{isFetching ? 'Searching…' : ''}</p>
            : data.length === 0 ? <p className="p-4 text-sm text-slate-500">Nothing found for “{q}”.</p>
            : data.map((r) => (
              <button key={r.kind + r.id} type="button" onClick={() => go(r)} className="tap flex w-full items-center justify-between gap-3 border-b border-slate-100 px-4 py-2 text-left last:border-0 hover:bg-brand-50">
                <span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-800">{r.title}</span><span className="block truncate text-xs text-slate-500">{r.subtitle}</span></span>
                <span className="shrink-0 text-xs text-slate-500">{KIND[r.kind]}</span>
              </button>
            ))}
        </div>
      )}
    </div>
  )
}

const NOTIFY = ['notifications']
function Notifications() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const ref = useDismiss(open, close)
  const { data } = useQuery({ queryKey: NOTIFY, queryFn: () => get(from('notifications').select('*').order('created_at', { ascending: false }).limit(30)), refetchInterval: 120000 })
  useRealtimeRefresh(NOTIFY, () => qc.invalidateQueries({ queryKey: NOTIFY }))
  const unread = (data || []).filter((n) => !n.read_at).length
  const toggle = async () => {
    setOpen(!open)
    if (!open && unread) {
      await rpc('mark_notifications_read').catch(() => {})
      setTimeout(() => qc.invalidateQueries({ queryKey: NOTIFY }), 3000)
    }
  }
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={toggle} aria-expanded={open} aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'} className="tap relative flex items-center justify-center rounded-lg text-brand-600 hover:bg-slate-100">
        <Bell className="h-5 w-5" />
        {unread > 0 && <span className="absolute right-1 top-1 min-w-5 rounded-full bg-danger-600 px-1 text-center text-xs font-semibold text-white">{unread}</span>}
      </button>
      {open && (
        <div className="fixed inset-x-3 top-16 z-40 max-h-[70vh] overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg md:absolute md:inset-x-auto md:right-0 md:top-full md:mt-1 md:w-96">
          {!data?.length ? <p className="p-4 text-sm text-slate-500">No notifications.</p> : data.map((n) => (
            <button key={n.id} type="button" onClick={() => { setOpen(false); if (n.link) navigate(n.link) }} className={`block w-full border-b border-slate-100 px-4 py-3 text-left last:border-0 hover:bg-brand-50 ${n.read_at ? '' : 'bg-brand-50'}`}>
              <span className="block text-sm font-semibold text-slate-800">{n.title}</span>
              {n.body && <span className="block text-sm text-slate-600">{n.body}</span>}
              <span className="block text-xs text-slate-500">{ago(n.created_at)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function UserMenu() {
  const { member } = useTeamMember()
  const { signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const ref = useDismiss(open, close)
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Your account" className="tap flex items-center justify-center gap-2 rounded-lg px-1 text-brand-600 hover:bg-slate-100">
        <CircleUser className="h-6 w-6" />
        <span className="hidden text-sm font-semibold lg:inline">{member.name}</span>
      </button>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-1 w-60 rounded-lg border border-slate-200 bg-white py-2 shadow-lg">
          <p className="px-4 pb-2 text-sm"><span className="block font-semibold text-slate-800">{member.name}</span><span className="text-slate-500">{member.opsLevel ? roleLabel(member.accessRole) : member.role}</span></p>
          <Link to="/change-password" onClick={() => setOpen(false)} className="tap flex items-center px-4 text-sm hover:bg-brand-50">Change password</Link>
          <button type="button" onClick={signOut} className="tap flex w-full items-center px-4 text-sm hover:bg-brand-50">Sign out</button>
        </div>
      )}
    </div>
  )
}

function PendingBar() {
  const { member } = useTeamMember()
  const { push } = useToast()
  const qc = useQueryClient()
  const [items, setItems] = useState(() => pending(member.id))
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const refresh = () => setItems(pending(member.id))
    const run = async () => {
      setOnline(navigator.onLine)
      if (!navigator.onLine || !pending(member.id).length) return
      const n = await flush(member.id)
      if (n) { push(`${n} waiting scan${n === 1 ? '' : 's'} saved`, { tone: 'success' }); qc.invalidateQueries() }
    }
    const events = [['ooty-pending', refresh], ['online', run], ['offline', run]]
    events.forEach(([e, f]) => window.addEventListener(e, f))
    const timer = setInterval(run, 30000)
    run()
    return () => { events.forEach(([e, f]) => window.removeEventListener(e, f)); clearInterval(timer) }
  }, [member.id, push, qc])
  const failed = items.filter((x) => x.error)
  const waiting = items.length - failed.length
  if (online && !items.length) return null
  return (
    <div role="status" className="no-print border-b border-warn-500 bg-warn-50 px-4 py-2 text-sm text-warn-700">
      {!online && <p>No connection. You are seeing saved information.</p>}
      {waiting > 0 && <p>{waiting} scan{waiting === 1 ? '' : 's'} waiting to be saved.</p>}
      {failed.map((x) => (
        <p key={x.id} className="flex items-center gap-2"><span className="flex-1"><strong>{x.label}</strong> was not saved: {x.error}</span>
          <button type="button" aria-label="Dismiss" className="tap flex items-center justify-center" onClick={() => discard(x.id)}><X className="h-4 w-4" /></button></p>
      ))}
    </div>
  )
}

export default function Shell({ children }) {
  const { member } = useTeamMember()
  const { pathname } = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  useEffect(() => { setMenuOpen(false); window.scrollTo(0, 0) }, [pathname])
  const keys = menuFor(member)
  const items = keys.map((k) => ({ ...I[k], key: k }))
  const { data: counts } = useQuery({ queryKey: ['home'], queryFn: () => rpc('home_summary'), enabled: member.opsLevel >= 3, refetchInterval: 300000 })
  const countFor = (k) => counts?.[COUNTS[k]] || 0
  const bottom = items.length > 5 ? items.slice(0, 4) : items
  const rest = items.slice(bottom.length)
  const side = ({ isActive }) => `mx-3 flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium ${isActive ? 'bg-white text-brand-600' : 'text-white/90 hover:bg-white/10'}`
  const tab = (active) => `tap flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 border-t-2 px-0.5 text-xs font-medium ${active ? 'border-gold text-brand-600' : 'border-transparent text-slate-500'}`

  return (
    <div className="min-h-screen md:pl-56">
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-56 flex-col bg-brand-600 md:flex">
        <p className="px-5 py-5 font-display text-xl font-semibold text-white">OotyMade</p>
        <nav aria-label="Main menu" className="flex-1 overflow-y-auto pb-4">
          {GROUPS.map(([title, group]) => [title, items.filter((i) => group.includes(i.key)).sort((x, y) => group.indexOf(x.key) - group.indexOf(y.key))]).filter(([, list]) => list.length).map(([title, list]) => (
            <div key={title} className="pt-3 first:pt-0">
              {title && <p className="px-6 pb-1 text-xs font-medium text-white/70">{title}</p>}
              {list.map(({ key, to, label, icon: Icon }) => (
                <NavLink key={key} to={to} end={to === '/'} className={side}><Icon className="h-5 w-5 shrink-0" /><span className="flex-1">{label}</span>{countFor(key) > 0 && <span className="min-w-6 rounded-full bg-gold px-1.5 text-center text-xs font-semibold leading-5 text-brand-900">{countFor(key)}<span className="sr-only"> waiting</span></span>}</NavLink>
              ))}
            </div>
          ))}
        </nav>
      </aside>

      <header className="no-print safe-top sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="flex items-center gap-2 px-3 py-2">
          {member.opsLevel >= 3 ? <GlobalSearch /> : <p className="flex-1 font-display text-lg font-semibold text-brand-600 md:invisible">OotyMade</p>}
          {member.opsLevel >= 1 && <Notifications />}
          <UserMenu />
        </div>
        <PendingBar />
      </header>

      <main className={`mx-auto ${pathname === '/' ? 'max-w-7xl' : 'max-w-5xl'} pb-[calc(var(--nav-footprint)+1rem)] md:pb-8`}>{children}</main>

      <nav aria-label="Main menu" className="no-print fixed inset-x-0 bottom-0 z-30 flex border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {bottom.map(({ key, to, label, icon: Icon }) => (
          <NavLink key={label} to={to} end={to === '/'} className={({ isActive }) => `${tab(isActive)} h-16`}><span className="relative"><Icon className="h-5 w-5" />{countFor(key) > 0 && <span className="absolute -top-1.5 left-3 min-w-4 rounded-full bg-gold px-1 text-center text-[11px] font-semibold leading-4 text-brand-900">{countFor(key)}<span className="sr-only"> waiting</span></span>}</span><span className="max-w-full truncate">{label}</span></NavLink>
        ))}
        {rest.length > 0 && (
          <button type="button" onClick={() => setMenuOpen(true)} className={`${tab(rest.some((r) => pathname.startsWith(r.to)))} h-16`}><Menu className="h-5 w-5" />Menu</button>
        )}
      </nav>
      <Sheet open={menuOpen} onClose={closeMenu} title="Menu">
        <div className="grid grid-cols-2 gap-2">
          {rest.map(({ to, label, icon: Icon }) => (
            <Link key={label} to={to} onClick={closeMenu} className="tap flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-3 text-sm font-medium text-slate-800"><Icon className="h-5 w-5 text-brand-600" />{label}</Link>
          ))}
        </div>
      </Sheet>
    </div>
  )
}

export function FullScreen({ loading, title, children, action }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50 px-6 text-center">
      {loading ? <Spinner className="h-6 w-6 text-brand-600" /> : <><p className="font-display text-xl font-semibold text-brand-600">{title}</p><p className="max-w-sm text-base text-slate-600">{children}</p>{action && <Button onClick={action.onClick}>{action.label}</Button>}</>}
    </div>
  )
}
