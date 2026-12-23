// One place for how dates, times and money are written across the app:
// 23 Dec 2026 · 4:05 pm · ₹1,25,000
const TZ = 'Asia/Kolkata'
const parse = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00+05:30`) : new Date(v))
const part = (d, opts) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, ...opts }).format(d)

export function fmtDate(v) {
  if (!v) return '—'
  const d = parse(v)
  return `${part(d, { day: 'numeric' })} ${part(d, { month: 'short' }).slice(0, 3)} ${part(d, { year: 'numeric' })}`
}
export function fmtTime(v) {
  if (!v) return ''
  return new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(v)).toLowerCase()
}
export const fmtDateTime = (v) => (v ? `${fmtDate(v)}, ${fmtTime(v)}` : '—')

export function inr(n, decimals) {
  if (n == null || n === '') return '—'
  const v = Number(n)
  const digits = decimals ?? (Number.isInteger(v) ? 0 : 2)
  return `${v < 0 ? '-' : ''}₹${Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}
export const num = (n) => Number(n || 0).toLocaleString('en-IN')

// Today's date (YYYY-MM-DD) in India, whatever the phone's own time zone.
export const todayIST = (offsetDays = 0) => new Date(Date.now() + 5.5 * 3600e3 + offsetDays * 864e5).toISOString().slice(0, 10)
export function ago(v) {
  const h = Math.floor((Date.now() - new Date(v).getTime()) / 3600e3)
  if (h < 1) return 'just now'
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'} ago`
  return `${Math.floor(h / 24)} days ago`
}

export const todayLong = () => `${part(new Date(), { weekday: 'long' })}, ${part(new Date(), { day: 'numeric' })} ${part(new Date(), { month: 'short' }).slice(0, 3)}`
export function greeting() {
  const h = Number(part(new Date(), { hour: 'numeric', hour12: false }))
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'
}
