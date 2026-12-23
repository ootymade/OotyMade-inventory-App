import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, Check, Minus, Plus, ScanLine } from 'lucide-react'
import { adjustStock, getProduct, listProducts, getProductByCode, markProductCounted } from '../../db/storage.js'
import { rpc } from '../../db/ops.js'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { ActionBar, Badge, Button, Card, Chips, Field, Input, PageHeader, SearchBox, SegmentedControl, Skeleton, Textarea, round } from '../../components/ui.jsx'
import { num } from '../../lib/format.js'

const MODES = [
  { value: 'in', label: 'Receive' },
  { value: 'out', label: 'Remove' },
  { value: 'count', label: 'Set count' },
]
const WORDS = { in: 'to add', out: 'to remove', count: 'counted on the shelf' }
const REASONS = {
  in: [
    { value: 'production', label: 'New production' },
    { value: 'received', label: 'Supplier delivery' },
    { value: 'adjustment', label: 'Correction' },
  ],
  out: [
    { value: 'sold', label: 'Sold' },
    { value: 'damaged', label: 'Damaged or lost' },
    { value: 'adjustment', label: 'Correction' },
  ],
}
const tidy = (n) => Number(n.toFixed(3))

export default function StockMove() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { member, can } = useTeamMember()
  const { push } = useToast()
  const ops = member.opsLevel >= 3
  const direct = can('stock.change')

  const [mode, setMode] = useState(MODES.some((m) => m.value === params.get('type')) ? params.get('type') : 'in')
  const [product, setProduct] = useState(null)
  const [loadingProduct, setLoadingProduct] = useState(Boolean(params.get('productId') || params.get('code')))
  const [search, setSearch] = useState('')
  const [results, setResults] = useState(null)
  const [typed, setTyped] = useState('')
  const [picked, setPicked] = useState('')
  const [batch, setBatch] = useState({ no: '', best: '' })
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  // A batch is recorded straight into stock, so only people who may change
  // stock without approval can choose it.
  const reasons = (REASONS[mode] || []).filter((r) => r.value !== 'production' || (ops && direct))
  const reason = reasons.some((r) => r.value === picked) ? picked : reasons[0]?.value
  const making = reason === 'production'
  const noteNeeded = ops && ['adjustment', 'damaged'].includes(reason)

  const now = product?.quantity ?? 0
  // Set count starts from the number the app has, so an untouched screen can
  // never set the stock to zero.
  const shown = typed === '' ? (mode === 'count' ? String(now) : '0') : typed
  const qty = Number(shown) || 0
  const after = tidy(mode === 'in' ? now + qty : mode === 'out' ? now - qty : qty)
  const step = (by) => setTyped(String(Math.max(0, tidy(qty + by))))
  const choose = (p) => { setProduct(p); setSearch(''); setTyped('') }

  useEffect(() => {
    const productId = params.get('productId')
    const code = params.get('code')
    if (!productId && !code) return
    ;(productId ? getProduct(productId) : getProductByCode(code))
      .then((p) => {
        setProduct(p || null)
        if (!p) push(code ? `No product found for code "${code}"` : 'Product not found', { tone: 'error' })
      })
      .catch((err) => push(err.message, { tone: 'error' }))
      .finally(() => setLoadingProduct(false))
  }, [params, push])

  useEffect(() => {
    if (!search.trim()) { setResults(null); return undefined }
    let cancelled = false
    listProducts({ search }).then((items) => !cancelled && setResults(items.slice(0, 8))).catch((err) => push(err.message, { tone: 'error' }))
    return () => { cancelled = true }
  }, [search, push])

  const submit = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      let result = {}
      if (making) {
        await rpc('add_production', { p_product_id: product.id, p_quantity: qty, p_batch_no: batch.no.trim(), p_made_on: null, p_best_before: batch.best, p_note: note.trim() })
      } else if (mode === 'count') {
        // Someone may have changed the stock since this screen opened.
        const fresh = await getProduct(product.id)
        const diff = tidy(qty - fresh.quantity)
        if (!diff) {
          if (!fresh.hasBeenCounted && direct) await markProductCounted(product.id, note.trim() || null)
          push('The count matches. Nothing needed to change.', { tone: 'success' })
          navigate(`/products/${product.id}`)
          return
        }
        result = await adjustStock({ productId: product.id, type: diff < 0 ? 'out' : 'in', quantity: Math.abs(diff), reason: 'adjustment', note: `Counted ${qty}${note.trim() && `. ${note.trim()}`}`, member })
      } else {
        result = await adjustStock({ productId: product.id, type: mode, quantity: qty, reason, note, member })
      }
      if (result.pending) push('Sent for approval. Stock changes when it is approved.', { tone: 'warn', duration: 5000 })
      else push(`${product.name}: stock updated`, { tone: 'success' })
      if (result.crossedBelowThreshold) push(`${product.name} is now low on stock`, { tone: 'warn', duration: 5000 })
      navigate(`/products/${product.id}`)
    } catch (err) {
      push(err.message, { tone: 'error' })
    } finally {
      setSaving(false)
    }
  }

  const ready = product && (mode === 'count' ? shown !== '' : qty > 0) && after >= 0 && (!making || (batch.no.trim() && batch.best)) && (!noteNeeded || note.trim())
  const missing = product && (after < 0 ? 'There is not enough stock to remove that many.' : mode !== 'count' && qty <= 0 ? 'Enter how many.' : making && !batch.no.trim() ? 'Enter the batch number.' : making && !batch.best ? 'Enter the best before date.' : noteNeeded && !note.trim() ? 'Write why in the note.' : '')
  const low = product && product.quantity <= product.lowStockThreshold

  return (
    <form onSubmit={submit}>
      <PageHeader title="Update stock" back right={<button type="button" aria-label="Scan a barcode" onClick={() => navigate('/scan?redirect=stock-move')} className={`${round} !border-brand-600 !bg-brand-600 !text-gold`}><ScanLine className="h-[22px] w-[22px]" /></button>} />
      <div className="space-y-3.5 px-5 py-2">
        <div className="relative">
          <SearchBox aria-label="Search product" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (results?.length) choose(results[0]) } }} placeholder={product ? 'Search another product' : 'Search product or SKU'} />
          {results && (
            <Card className="absolute inset-x-0 top-full z-10 mt-1 max-h-80 divide-y divide-slate-100 overflow-y-auto !p-0 shadow-lg">
              {results.length === 0 && <p className="p-4 text-sm text-slate-600">No product found.</p>}
              {results.map((p) => <button key={p.id} type="button" onClick={() => choose(p)} className="tap flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-brand-50"><span className="min-w-0"><span className="block text-sm font-semibold text-slate-900">{p.name}</span><span className="text-xs text-slate-500">{p.sku}</span></span><span className="shrink-0 text-xs text-slate-500">{num(p.quantity)} {p.unit}</span></button>)}
            </Card>
          )}
        </div>

        <SegmentedControl options={MODES} value={mode} onChange={(m) => { setMode(m); setTyped('') }} />

        {loadingProduct ? <Skeleton className="h-64 !rounded-3xl" /> : !product ? <Card className="!rounded-3xl py-12 text-center text-sm text-slate-600">Search for a product, or scan its barcode.</Card> : (
          <Card className="space-y-4 !rounded-3xl !p-[18px]">
            <div className="flex items-start gap-3">
              {product.photo && <img src={product.photo} alt="" className="h-12 w-12 shrink-0 rounded-xl object-cover" />}
              <div className="min-w-0 flex-1"><h2 className="text-lg font-bold leading-tight text-slate-900">{product.name}</h2><p className="mt-0.5 text-[13px] text-slate-500">{product.sku}{product.location && ` · Shelf ${product.location}`}</p></div>
              <Badge tone={product.quantity <= 0 ? 'danger' : low ? 'warn' : 'ok'} className="!text-xs">{product.quantity <= 0 ? 'Out of stock' : low ? 'Low' : 'In stock'}</Badge>
            </div>
            <div className="flex items-center justify-center gap-4">
              <button type="button" aria-label="Decrease quantity" onClick={() => step(-1)} className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600"><Minus className="h-7 w-7" strokeWidth={2.4} /></button>
              <label className="min-w-0 flex-1 text-center sm:max-w-52"><input aria-label={`Quantity ${WORDS[mode]}`} type="number" inputMode="decimal" min="0" step="any" value={shown} onFocus={(e) => e.target.select()} onChange={(e) => setTyped(e.target.value)} className="w-full rounded-xl bg-transparent text-center !font-display text-6xl font-semibold leading-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" /><span className="mt-1 block text-[13px] text-slate-500">{product.unit} {WORDS[mode]}</span></label>
              <button type="button" aria-label="Increase quantity" onClick={() => step(1)} className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white"><Plus className="h-7 w-7" strokeWidth={2.4} /></button>
            </div>
            <p aria-live="polite" className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3.5 py-3 text-sm text-slate-700"><span>Now <strong>{num(now)}</strong></span><ArrowRight aria-hidden="true" className="h-[18px] w-[18px]" />{after < 0 ? <strong className="text-danger-700">Only {num(now)} in stock</strong> : <span>After saving <strong className="text-lg text-brand-600">{num(after)}</strong></span>}</p>
          </Card>
        )}

        {making && <div className="grid grid-cols-2 gap-2.5"><Field label="Batch"><Input value={batch.no} onChange={(e) => setBatch({ ...batch, no: e.target.value })} placeholder="B-1124" autoComplete="off" className="!px-3" /></Field><Field label="Best before"><Input type="date" value={batch.best} onChange={(e) => setBatch({ ...batch, best: e.target.value })} className="!px-3" /></Field></div>}
        {reasons.length > 0 && <div><p className="mb-2 text-[13px] font-semibold text-slate-700">Reason</p><Chips label="Reason" options={reasons} value={reason} onChange={setPicked} /></div>}
        <Field label={noteNeeded ? 'Why (needed)' : 'Note (optional)'}><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <p className="text-[13px] text-slate-500">{!direct && 'Your change is applied after an owner or admin approves it. '}Goods sent back by a customer go through Returns, not here.</p>
      </div>
      <ActionBar outside>{missing && <p role="status" className="mb-2 text-center text-[13px] text-slate-600">{missing}</p>}<Button type="submit" size="lg" className="w-full" disabled={!ready || saving}><Check aria-hidden="true" className="h-5 w-5 text-gold" strokeWidth={2.6} />{saving ? 'Saving…' : direct ? 'Save stock update' : 'Send for approval'}</Button></ActionBar>
    </form>
  )
}
