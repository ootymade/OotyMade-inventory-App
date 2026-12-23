import { useEffect } from 'react'
import { AlertIcon, ChevronLeftIcon, SearchIcon } from './icons.jsx'
import { useNavigate } from 'react-router-dom'
import { useTeamMember } from '../context/TeamMemberContext.jsx'

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  as: As = 'button',
  ...props
}) {
  const base =
    'tap inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors disabled:bg-[#cfcab8] disabled:text-[#4a5243] disabled:border-transparent'
  const sizes = {
    md: 'px-5 text-base',
    lg: 'min-h-[54px] rounded-2xl px-6 text-base font-bold',
    sm: 'px-4 text-sm',
    icon: 'p-0',
  }
  const variants = {
    primary: 'bg-brand-600 text-white hover:bg-brand-700',
    secondary: 'bg-brand-50 text-brand-600 hover:bg-brand-100',
    danger: 'bg-danger-600 text-white hover:bg-danger-700',
    ghost: 'bg-transparent text-brand-700 px-3 hover:bg-brand-50',
    outline: 'border-[1.5px] border-brand-600 bg-white text-brand-600 hover:bg-brand-50',
  }
  return <As className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} {...props} />
}

export function Card({ className = '', ...props }) {
  return (
    <div
      className={`rounded-2xl border border-slate-200 bg-white p-4 ${className}`}
      {...props}
    />
  )
}

export function Field({ label, hint, error, children }) {
  return (
    <label className="block">
      {label && <span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>}
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-slate-400">{hint}</span>}
      {error && <span role="alert" className="mt-1 block text-sm text-danger-700">{error}</span>}
    </label>
  )
}

export function Input({ className = '', ...props }) {
  return (
    <input
      className={`tap w-full rounded-[var(--radius-md)] border-[1.5px] border-slate-300 bg-field px-4 text-base text-slate-900 outline-none placeholder:text-slate-400 focus:border-brand-600 focus:ring-2 focus:ring-brand-100 ${className}`}
      {...props}
    />
  )
}

export function Select({ className = '', children, ...props }) {
  return (
    <select
      className={`tap w-full rounded-[var(--radius-md)] border-[1.5px] border-slate-300 bg-field px-4 text-base text-slate-900 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100 ${className}`}
      {...props}
    >
      {children}
    </select>
  )
}

export function Textarea({ className = '', ...props }) {
  return (
    <textarea
      className={`w-full rounded-[var(--radius-md)] border-[1.5px] border-slate-300 bg-field px-4 py-3 text-base text-slate-900 outline-none placeholder:text-slate-400 focus:border-brand-600 focus:ring-2 focus:ring-brand-100 ${className}`}
      {...props}
    />
  )
}

// Outline + colored dot — generic-purpose badge. Pass `dot` to show the
// status dot; informational badges (a quantity, a "Hidden" marker) stay
// dot-less by default so they don't read as a status.
export function Badge({ tone = 'slate', dot = false, children, className = '' }) {
  const tones = {
    slate: 'border-transparent text-slate-700 bg-[#e7e4d6]',
    brand: 'border-brand-100 text-brand-700 bg-brand-50',
    info: 'border-info-50 text-info-700 bg-info-50',
    danger: 'border-danger-50 text-danger-700 bg-danger-50',
    warn: 'border-warn-50 text-warn-700 bg-warn-50',
    ok: 'border-ok-50 text-ok-700 bg-ok-50',
  }
  const dotTones = {
    slate: 'bg-slate-400',
    brand: 'bg-brand-500',
    info: 'bg-info-700',
    danger: 'bg-danger-600',
    warn: 'bg-warn-600',
    ok: 'bg-ok-600',
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[9px] border px-2 py-0.5 text-[13px] font-semibold ${tones[tone]} ${className}`}
    >
      {dot && <span className={`h-[7px] w-[7px] shrink-0 rounded-full ${dotTones[tone]}`} />}
      {children}
    </span>
  )
}

// One shared status badge for Shopify orders, Direct orders and Purchase
// orders — see src/lib/orderStatus.js for the label/tone mapping. Database
// values are never changed; this only decides how each value is drawn.
export function StatusBadge({ kind, value, className = '' }) {
  // Imported lazily inline to avoid a circular import (orderStatus.js has
  // no UI dependency of its own, so this is just keeping the import local
  // to where it's used).
  // eslint-disable-next-line no-use-before-define
  const { label, tone } = getStatusMeta(kind, value)
  return (
    <Badge tone={tone} dot className={className}>
      {label}
    </Badge>
  )
}

// White circle for the icon buttons at the top of a screen.
export const round = 'tap flex shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-brand-600 hover:bg-brand-50'

export function PageHeader({ title, subtitle, back, right }) {
  const navigate = useNavigate()
  return (
    <div className="px-5 pb-2 pt-4 print:hidden">
      <div className="flex items-center gap-3">
        {back && (
          <button
            onClick={() => navigate(-1)}
            className={round}
            aria-label="Back"
          >
            <ChevronLeftIcon className="h-5 w-5" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl font-semibold leading-tight text-slate-900">{title}</h1>
          {subtitle && <p className="text-sm leading-snug text-slate-500">{subtitle}</p>}
        </div>
        {right}
      </div>
    </div>
  )
}

// Same component as PageHeader — "AppBar" is the design-system name for it.
export const AppBar = PageHeader

export function EmptyState({ icon, title, subtitle, action }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      {icon && <div className="mb-3 text-slate-300">{icon}</div>}
      <p className="font-semibold text-slate-700">{title}</p>
      {subtitle && <p className="mt-1 max-w-md text-sm text-slate-400">{subtitle}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

// Inline message block for "this didn't work / isn't set up" states, in the
// same soft card style as everything else. tone: 'warn' (needs setup or
// attention) or 'danger' (a real error). `action` is an optional Button.
export function InlineNotice({ tone = 'warn', title, children, action, className = '' }) {
  const tones = {
    warn: 'bg-warn-50 ring-warn-500/30 text-warn-700',
    danger: 'bg-danger-50 ring-danger-500/30 text-danger-700',
  }
  return (
    <div role="alert" className={`flex items-start gap-3 rounded-[var(--radius-lg)] p-4 ring-1 ${tones[tone]} ${className}`}>
      <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">
        {title && <p className="text-sm font-bold">{title}</p>}
        {children && <div className="break-words text-sm">{children}</div>}
        {action && <div className="pt-2">{action}</div>}
      </div>
    </div>
  )
}

export function Spinner({ className = '' }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
    </svg>
  )
}

// Loading placeholder — a single shared shape instead of every screen
// hand-rolling its own `animate-pulse` div. Respects prefers-reduced-motion
// globally (see index.css), no extra work needed here.
export function Skeleton({ className = '' }) {
  return <div className={`animate-pulse rounded-[var(--radius-md)] bg-slate-200 ${className}`} />
}

// Role-aware wrapper around the existing `member.isAdmin` flag — a drop-in
// replacement for inline `{member?.isAdmin && (...)}` checks, so the
// condition lives in one place. Same semantics: renders `children` only
// for an admin, otherwise `fallback` (default: nothing). Does not change
// who can see what — it reads the exact same flag the inline checks did.
export function AdminOnly({ children, fallback = null }) {
  const { member } = useTeamMember()
  return member?.isAdmin ? children : fallback
}

// Up to three choices sit side by side in one track; longer lists become a row
// of pills that scrolls. Controlled: `value` and `onChange(nextValue)`.
export function SegmentedControl({ options, value, onChange, className = '' }) {
  if (options.length > 3) return <Chips options={options} value={value} onChange={onChange} className={className} scroll />
  return (
    <div className={`flex gap-1 rounded-lg bg-track p-1 md:w-fit ${className}`} role="tablist">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="tab"
          aria-selected={value === opt.value}
          onClick={() => onChange(opt.value)}
          className={`tap flex-1 whitespace-nowrap rounded-[11px] px-2 text-sm leading-tight md:min-w-32 md:px-4 ${value === opt.value ? 'bg-white font-bold text-slate-900 shadow-[0_1px_2px_rgba(30,58,26,0.15)]' : 'font-semibold text-slate-600 hover:text-slate-900'}`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

export function Chips({ options, value, onChange, className = '', scroll, label }) {
  return (
    <div className={`flex gap-2 ${scroll ? 'overflow-x-auto pb-0.5' : 'flex-wrap'} ${className}`} role="group" aria-label={label}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          aria-pressed={value === opt.value}
          onClick={() => onChange(opt.value)}
          className={`tap shrink-0 rounded-full border px-4 text-sm font-semibold ${value === opt.value ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-900 hover:bg-brand-50'}`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

// The main button of a one-job screen: fixed to the bottom edge on phones
// (Shell hides the menu bar there), in the page on larger screens.
export function ActionBar({ children, className = '', outside }) {
  return (
    <div className={`no-print fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3.5 md:static md:rounded-2xl md:border md:p-4 ${outside ? 'md:mx-5 md:mt-2' : ''}`}>
      <div className={`mx-auto max-w-5xl ${className}`}>{children}</div>
    </div>
  )
}

// Replaces the app's four duplicated "search input with a left icon"
// blocks. Same props as a plain <input>.
export function SearchBox({ className = '', ...props }) {
  return (
    <div className={`relative ${className}`}>
      <SearchIcon className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
      <input
        type="search"
        className="tap w-full rounded-[var(--radius-md)] border-[1.5px] border-slate-300 bg-white py-0 pl-11 pr-4 text-base text-slate-900 outline-none placeholder:text-slate-400 focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
        {...props}
      />
    </div>
  )
}

// A bottom sheet on phones, a centred dialog on larger screens.
export function Sheet({ open, onClose, title, children }) {
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-end justify-center md:items-center">
      <button aria-label="Close" onClick={onClose} className="absolute inset-0 bg-slate-900/40" />
      <div className="relative max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:rounded-3xl">
        <div className="mx-auto mb-4 h-1.5 w-10 shrink-0 rounded-full bg-slate-200" />
        {title && <h2 className="mb-3 text-lg font-bold text-slate-900">{title}</h2>}
        {children}
      </div>
    </div>
  )
}

// ---- shared order-status vocabulary ----
// One label/tone table shared by Shopify orders, Direct orders and
// Purchase orders. The stored database values are never touched — this
// only maps an existing value to how it's drawn. `kind` picks which of
// the three independent status columns `value` came from, since the same
// word can mean different things in each (e.g. Shopify has no "draft").
const STATUS_META = {
  shopify: {
    new: { label: 'New', tone: 'slate' },
    packing: { label: 'Ready to pack', tone: 'brand' },
    packed: { label: 'Packed', tone: 'warn' },
    shipped: { label: 'Dispatched', tone: 'info' },
    delivered: { label: 'Delivered', tone: 'ok' },
  },
  order: {
    New: { tone: 'slate' },
    'Payment pending': { tone: 'warn' },
    'Ready to pack': { tone: 'brand' },
    Packed: { tone: 'brand' },
    Dispatched: { tone: 'info' },
    'In transit': { tone: 'info' },
    Delivered: { tone: 'ok' },
    'On hold': { tone: 'warn' },
    Cancelled: { tone: 'danger' },
    'Return received': { tone: 'warn' },
    Closed: { tone: 'slate' },
  },
  direct: {
    draft: { label: 'Draft', tone: 'slate' },
    confirmed: { label: 'Confirmed', tone: 'brand' },
    shipped: { label: 'Dispatched', tone: 'brand' },
    delivered: { label: 'Delivered', tone: 'ok' },
    cancelled: { label: 'Cancelled', tone: 'danger' },
  },
  po: {
    draft: { label: 'Draft', tone: 'slate' },
    ordered: { label: 'Ordered', tone: 'brand' },
    partially_received: { label: 'Partially received', tone: 'warn' },
    received: { label: 'Received', tone: 'ok' },
  },
}

export function getStatusMeta(kind, value) {
  return { label: value, tone: 'slate', ...STATUS_META[kind]?.[value] }
}
