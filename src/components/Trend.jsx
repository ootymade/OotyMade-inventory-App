import { useState } from 'react'
import { fmtDate } from '../lib/format.js'

// Round axis steps: 1, 2, 5, 10, 20, 50...
function step(max, whole) {
  const raw = Math.max(max / 3, whole ? 1 : 0.01)
  const p = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw)
}

// Daily bars for one measure. Hover, tap or use the arrow keys to read a day;
// the same numbers are in the table underneath. points: [{ day, value }], the
// last one being today, which is drawn lighter because it is not finished.
export default function Trend({ points, label, format, axis = format, whole, unit }) {
  const [at, setAt] = useState(null)
  const s = step(Math.max(0, ...points.map((p) => p.value)), whole)
  const top = Math.max(s, Math.ceil(Math.max(0, ...points.map((p) => p.value)) / s) * s)
  const ticks = Array.from({ length: Math.round(top / s) + 1 }, (_, i) => i * s)
  const n = points.length
  const last = n - 1
  const cur = at == null ? null : points[Math.min(at, last)]
  const onKey = (e) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!move) return
    e.preventDefault()
    setAt(Math.max(0, Math.min(last, (at ?? last + (move < 0 ? 1 : 0)) + move)))
  }
  const pick = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    setAt(Math.max(0, Math.min(last, Math.floor(((e.clientX - r.left) / r.width) * n))))
  }
  return (
    <div>
      <div className="flex h-52 gap-2 pt-10 sm:h-60">
        <div aria-hidden="true" className="relative w-11 shrink-0 text-right text-xs text-slate-500">
          {ticks.map((t) => <span key={t} className="absolute right-0 translate-y-1/2 whitespace-nowrap" style={{ bottom: `${(t / top) * 100}%` }}>{axis(t)}</span>)}
        </div>
        <div
          role="group" tabIndex={0} aria-label={`${label} per day. Use the left and right arrow keys to read each day.`}
          className="relative min-w-0 flex-1 touch-pan-y rounded-sm" onPointerMove={pick} onPointerDown={pick} onPointerLeave={(e) => e.pointerType === 'mouse' && setAt(null)} onKeyDown={onKey} onBlur={() => setAt(null)}
        >
          {ticks.map((t) => <span key={t} className={`absolute inset-x-0 border-t ${t ? 'border-slate-100' : 'border-slate-300'}`} style={{ bottom: `${(t / top) * 100}%` }} />)}
          <div className="absolute inset-0 flex items-end">
            {points.map((p, i) => (
              <span key={p.day} className={`flex h-full min-w-0 flex-1 items-end justify-center ${n > 45 ? 'px-[0.5px]' : 'px-px sm:px-[2px]'} ${at === i ? 'bg-brand-50' : ''}`}>
                <span className={`w-full max-w-7 rounded-t-[3px] ${i === last ? 'bg-brand-400' : at === i ? 'bg-brand-600' : 'bg-brand-500'}`} style={{ height: `${(p.value / top) * 100}%` }} />
              </span>
            ))}
          </div>
          {cur && (
            <div role="status" className="pointer-events-none absolute -top-10 z-10 whitespace-nowrap rounded-md bg-brand-900 px-2.5 py-1.5 text-xs text-white" style={{ left: `${((Math.min(at, last) + 0.5) / n) * 100}%`, transform: `translateX(-${((Math.min(at, last) + 0.5) / n) * 100}%)` }}>
              <strong className="text-sm">{format(cur.value)}{unit && ` ${cur.value === 1 ? unit.replace(/s$/, '') : unit}`}</strong>{" · "}{fmtDate(cur.day)}{at >= last && ', so far'}
            </div>
          )}
        </div>
      </div>
      <p className="mt-2 flex justify-between pl-13 text-xs text-slate-500"><span>{fmtDate(points[0].day)}</span><span>Today so far</span></p>
      <details className="text-sm">
        <summary className="tap inline-flex cursor-pointer items-center font-semibold text-brand-600">Show as a table</summary>
        <div className="max-h-60 overflow-auto"><table className="w-full"><thead className="sr-only"><tr><th>Day</th><th>{label}</th></tr></thead><tbody>{[...points].reverse().map((p) => <tr key={p.day} className="border-b border-slate-100"><td className="py-1.5">{fmtDate(p.day)}</td><td className="text-right">{format(p.value)}</td></tr>)}</tbody></table></div>
      </details>
    </div>
  )
}
