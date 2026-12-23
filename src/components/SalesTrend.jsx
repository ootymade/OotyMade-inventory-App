import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { from, get, getAll } from '../db/ops.js'
import { useLoad, Loaded, Section } from './blocks.jsx'
import { Card } from './ui.jsx'
import Trend from './Trend.jsx'
import { fmtDate, inr, num, todayIST } from '../lib/format.js'

const DAY = 864e5
const dayOf = (v) => new Date(new Date(v).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10)
const PAID = ['Paid', 'Not captured', 'Part refunded']
const short = (n) => (n >= 1e5 ? `₹${+(n / 1e5).toFixed(1)}L` : n >= 1000 ? `₹${+(n / 1000).toFixed(1)}k` : `₹${num(n)}`)

function Delta({ now, before, days }) {
  if (!before) return <span className="text-xs text-slate-500">{days} days</span>
  const p = Math.round(((now - before) / before) * 100)
  const Icon = p < 0 ? ArrowDownRight : ArrowUpRight
  return <span className={`flex items-center gap-1 text-xs font-semibold ${p > 0 ? 'text-ok-700' : p < 0 ? 'text-danger-700' : 'text-slate-600'}`}>{p !== 0 && <Icon aria-hidden="true" className="h-4 w-4" />}{p === 0 ? 'Same as before' : `${p > 0 ? '+' : ''}${p}%`}</span>
}

export default function SalesTrend({ days, money }) {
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
    <Section title="Shopify orders"><Card className="!px-0 !pb-0 !pt-1">
      <Loaded query={query}>{({ rows, span, start, at, first }) => {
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
            <p className="pb-2 text-xs text-slate-500">{full ? `Without cancelled orders. Compared with the ${span} days before, up to the same time of day.` : first ? `No comparison yet: this app has orders from ${fmtDate(first)}.` : 'No Shopify orders yet.'}</p>
          </div>
        )
      }}</Loaded>
    </Card></Section>
  )
}
