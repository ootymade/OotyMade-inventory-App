import { useState } from 'react'
import { useLoad } from './blocks.jsx'
import { listProducts } from '../db/storage.js'
import { Input } from './ui.jsx'

// Type to find a product by name or SKU.
export default function ProductPicker({ value, onPick, label = 'Product', autoFocus }) {
  const [text, setText] = useState('')
  const products = useLoad(['products'], () => listProducts(), { staleTime: 60000 })
  const picked = products.data?.find((p) => p.id === value)
  if (picked) return <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"><span className="min-w-0"><span className="block font-semibold">{picked.name}</span><span className="text-slate-600">{picked.sku} · {picked.quantity} {picked.unit} in stock</span></span><button type="button" className="tap font-semibold text-brand-600 underline" onClick={() => { setText(''); onPick(null) }}>Change</button></div>
  const q = text.trim().toLowerCase()
  const hits = q ? (products.data || []).filter((p) => `${p.name} ${p.sku}`.toLowerCase().includes(q)).slice(0, 8) : []
  return (
    <div>
      <label className="block"><span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span><Input autoFocus={autoFocus} value={text} onChange={(e) => setText(e.target.value)} placeholder="Name or SKU" autoComplete="off" /></label>
      {q && <div className="mt-1 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">{hits.length ? hits.map((p) => <button key={p.id} type="button" className="tap flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-brand-50" onClick={() => onPick(p)}><span>{p.name}<span className="block text-xs text-slate-500">{p.sku}</span></span><span className="text-slate-600">{p.quantity} {p.unit}</span></button>) : <p className="px-3 py-3 text-sm text-slate-600">No product found.</p>}</div>}
    </div>
  )
}
