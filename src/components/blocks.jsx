import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRealtimeRefresh } from '../db/useRealtimeRefresh.js'
import { useToast } from '../context/ToastContext.jsx'
import { isNotSetUp } from '../db/ops.js'
import { Button, EmptyState, InlineNotice, Skeleton } from './ui.jsx'

// Loads something, keeps showing the last copy while refreshing, and reloads
// when any of `tables` changes on the shared database.
export function useLoad(key, fn, { tables = [], ...opts } = {}) {
  const qc = useQueryClient()
  useRealtimeRefresh(tables, () => qc.invalidateQueries({ queryKey: [key[0]] }))
  return useQuery({ queryKey: key, queryFn: fn, ...opts })
}

// Loading, error with retry, and empty states for every list and screen.
export function Loaded({ query, empty, children }) {
  const { data, error, isPending, refetch, isFetching } = query
  if (error && !data) {
    return isNotSetUp(error)
      ? <div className="px-4 py-4"><InlineNotice title="Not set up yet">This part needs a database update that has not been applied yet. Ask an owner.</InlineNotice></div>
      : <div className="px-4 py-4"><InlineNotice tone="danger" title="This could not be loaded" action={<Button size="sm" variant="outline" onClick={() => refetch()} disabled={isFetching}>Try again</Button>}>{error.message}</InlineNotice></div>
  }
  if (isPending) return <div className="space-y-3 px-4 py-4" aria-label="Loading">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-20" />)}</div>
  if (empty && Array.isArray(data) && data.length === 0) return <EmptyState {...empty} />
  return children(data)
}

// Runs an action, says what happened, then reloads what is on screen.
export function useAction(fn, { done, onDone } = {}) {
  const qc = useQueryClient()
  const { push } = useToast()
  return useMutation({
    mutationFn: fn,
    networkMode: 'always',
    onSuccess: async (result, vars) => {
      const text = typeof done === 'function' ? done(result, vars) : done
      if (text) push(text, { tone: 'success' })
      onDone?.(result, vars)
      await qc.invalidateQueries()
    },
    onError: (err) => push(err.message, { tone: 'error', duration: 6000 }),
  })
}

// Table on wide screens, cards on phones. columns: { key, label, render,
// right, sort } — `sort` (a value function) makes the heading clickable.
export function DataTable({ columns, rows, card, rowKey = (r) => r.id, caption }) {
  const [sort, setSort] = useState(null)
  const col = sort && columns.find((c) => c.key === sort.key)
  const sorted = col ? [...rows].sort((a, b) => {
    const x = col.sort(a), y = col.sort(b)
    return (x == null) - (y == null) || (x < y ? -1 : x > y ? 1 : 0) * (sort.desc ? -1 : 1)
  }) : rows
  return (
    <>
      <div className={`${card ? 'hidden md:block' : ''} max-h-[75vh] overflow-auto rounded-2xl border border-slate-200 bg-white`}>
        <table className="w-full text-left text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700">
            <tr>{columns.map((c) => (
              <th key={c.key} scope="col" aria-sort={sort?.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined} className={`whitespace-nowrap px-3 py-2 font-semibold ${c.right ? 'text-right' : ''}`}>
                {c.sort ? <button type="button" className="min-h-8 font-semibold underline decoration-slate-300 underline-offset-4" onClick={() => setSort({ key: c.key, desc: sort?.key === c.key ? !sort.desc : false })}>{c.label}{sort?.key === c.key ? (sort.desc ? ' ↓' : ' ↑') : ''}</button> : c.label}
              </th>))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sorted.map((r) => <tr key={rowKey(r)} className="align-top hover:bg-brand-50/50">{columns.map((c) => <td key={c.key} className={`px-3 py-2.5 ${c.right ? 'whitespace-nowrap text-right' : ''}`}>{c.render(r)}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
      {card && <div className="space-y-3 md:hidden">{sorted.map((r) => <div key={rowKey(r)}>{card(r)}</div>)}</div>}
    </>
  )
}

export function Stat({ label, value, tone, sub }) {
  return (
    <div className="h-full rounded-2xl border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-600">{label}</p>
      <p className={`mt-1 text-[28px] font-bold leading-tight ${tone === 'danger' ? 'text-danger-700' : tone === 'warn' ? 'text-warn-700' : 'text-slate-900'}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
    </div>
  )
}

export const Section = ({ title, right, children }) => (
  <section>
    <div className="mb-2 flex min-h-8 items-center justify-between gap-2"><h2 className="text-[15px] font-bold text-slate-900">{title}</h2>{right}</div>
    {children}
  </section>
)

export const TextLink = 'font-semibold text-brand-600 underline underline-offset-2'
