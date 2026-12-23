import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Check, Minus, Plus, X } from 'lucide-react'
import { listCustomers, createDirectOrder, getProductByCode } from '../../db/storage.js'
import { rpc } from '../../db/ops.js'
import { DEFAULT_GST_RATE } from '../../db/businessInfo.js'
import { useEntities } from '../ops/Invoices.jsx'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { useLoad } from '../../components/blocks.jsx'
import CodeScanner from '../../components/CodeScanner.jsx'
import ProductPicker from '../../components/ProductPicker.jsx'
import { ActionBar, Button, Card, Chips, Field, Input, PageHeader, SegmentedControl, Select, Sheet, Textarea } from '../../components/ui.jsx'
import { inr, num } from '../../lib/format.js'
import { normPhone } from '../../lib/phone.js'

const SOURCES = [
  { value: 'WhatsApp', label: 'WhatsApp' }, { value: 'Phone', label: 'Phone' }, { value: 'Shop visit', label: 'Walk-in' },
  { value: 'Instagram', label: 'Instagram' }, { value: 'Email', label: 'Email' }, { value: 'Other', label: 'Other' },
]
const BLANK = { name: '', address: '', state: 'Tamil Nadu', gstin: '' }
const Heading = ({ children }) => <h2 className="mb-2 text-[15px] font-bold text-slate-900">{children}</h2>

export default function DirectOrderForm() {
  const navigate = useNavigate()
  const { member, can } = useTeamMember()
  const { push } = useToast()
  const ops = member.opsLevel >= 3

  const [text, setText] = useState('')
  const [chosen, setChosen] = useState(null)
  const [fields, setFields] = useState(BLANK)
  const [lines, setLines] = useState([])
  const [adding, setAdding] = useState(false)
  const [entityPick, setEntityPick] = useState('')
  const [source, setSource] = useState('WhatsApp')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  const customers = useLoad(['direct-customers'], listCustomers)
  const entities = useEntities(ops)
  const companies = (entities.data || []).filter((e) => e.active)
  const entityId = entityPick || (companies.length === 1 ? companies[0].id : '')

  // The number typed: first the saved direct customers, then anyone who has
  // ordered before on any channel.
  const phone = normPhone(text)
  const history = useLoad(['order-customer', phone], async () => (await rpc('list_customers', { p_search: phone })).find((c) => c.phone_key === phone) || null, { enabled: ops && can('customers.view') && Boolean(phone) })
  const known = history.data
  const matches = useMemo(() => {
    const q = text.trim().toLowerCase(), digits = q.replace(/\D/g, '')
    if (chosen || q.length < 3) return []
    return (customers.data || []).filter((c) => c.name.toLowerCase().includes(q) || (digits.length >= 4 && (c.phone || '').replace(/\D/g, '').includes(digits.slice(-10)))).slice(0, 5)
  }, [text, chosen, customers.data])
  const pickCustomer = (c) => { setChosen(c); setText(c.phone || c.name) }
  const name = fields.name || known?.name || ''

  const update = (id, patch) => setLines((ls) => ls.map((l) => (l.productId === id ? { ...l, ...patch } : l)))
  const addProduct = (p) => {
    if (!p) return
    setLines((ls) => (ls.some((l) => l.productId === p.id)
      ? ls.map((l) => (l.productId === p.id ? { ...l, quantity: Number(l.quantity) + 1 } : l))
      // the selling price is typed in; a cost price must never end up on a quote
      : [...ls, { productId: p.id, name: p.name, stock: p.quantity, unit: p.unit, hsnCode: p.hsnCode || '1806', quantity: 1, unitPrice: '', gstRate: p.gstRate ?? DEFAULT_GST_RATE }]))
    setAdding(false)
  }
  const onCode = async (code) => {
    try {
      const p = await getProductByCode(code)
      if (p) addProduct(p)
      else push(`No product found for code "${code}"`, { tone: 'error' })
    } catch (err) { push(err.message, { tone: 'error' }) }
  }

  const amount = (l) => Number(l.quantity) * Number(l.unitPrice)
  const units = lines.reduce((s, l) => s + Number(l.quantity || 0), 0)
  const subtotal = lines.reduce((s, l) => s + amount(l), 0)
  const tax = lines.reduce((s, l) => s + (amount(l) * (Number(l.gstRate) || 0)) / 100, 0)

  const submit = async (e) => {
    e.preventDefault()
    const problem = !chosen && !name.trim() ? 'Enter the customer’s name'
      : !chosen && !phone ? 'Enter a 10-digit phone number'
      : !lines.length ? 'Add at least one item'
      : lines.some((l) => !(Number(l.quantity) > 0)) ? 'Enter a quantity for every item'
      : lines.some((l) => !(Number(l.unitPrice) > 0)) ? 'Enter a price for every item'
      : ops && !entityId ? 'Choose the company this order is billed from' : ''
    if (problem) { push(problem, { tone: 'error' }); return }
    setSaving(true)
    try {
      const order = await createDirectOrder({
        customerId: chosen?.id,
        newCustomer: chosen ? undefined : { ...fields, name: name.trim(), phone },
        items: lines, note, member, entityId, source,
      })
      push('Order created. Check it, then confirm to issue the invoice.', { tone: 'success', duration: 5000 })
      navigate(`/direct-orders/${order.id}`, { replace: true })
    } catch (err) {
      push(err.message, { tone: 'error' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <PageHeader title="New direct order" back />
      <div className="space-y-4 px-5 py-2">
        <Card className="space-y-2.5 !p-3.5">
          <Field label="Customer phone"><Input inputMode="tel" autoComplete="off" placeholder="Phone number, or a saved name" value={text} onChange={(e) => { setText(e.target.value); setChosen(null) }} className="!text-[17px] font-semibold placeholder:font-normal placeholder:text-base" /></Field>
          {matches.length > 0 && <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">{matches.map((c) => <li key={c.id}><button type="button" onClick={() => pickCustomer(c)} className="tap flex w-full items-center justify-between gap-3 px-3.5 text-left text-sm hover:bg-brand-50"><strong className="min-w-0 truncate">{c.name}</strong><span className="shrink-0 text-slate-500">{c.phone}</span></button></li>)}</ul>}
          {(chosen || known) && <p role="status" className="flex items-center gap-2.5 rounded-xl bg-ok-50 px-3 py-2.5 text-sm text-ok-700"><Check aria-hidden="true" className="h-5 w-5 shrink-0" /><span className="min-w-0"><strong>{chosen?.name || known.name || 'Known customer'}</strong>{Number(known?.orders) > 0 && ` · ${Number(known.orders) > 1 ? 'repeat customer · ' : ''}${num(known.orders)} order${Number(known.orders) === 1 ? '' : 's'}`}{chosen && !known && ' · saved customer'}</span></p>}
          {!chosen && phone && !matches.some((c) => normPhone(c.phone) === phone) && (
            <div className="space-y-3 pt-1">
              <Field label="Name"><Input value={fields.name || known?.name || ''} onChange={(e) => setFields({ ...fields, name: e.target.value })} /></Field>
              <Field label="Address"><Textarea rows={2} value={fields.address} onChange={(e) => setFields({ ...fields, address: e.target.value })} /></Field>
              <div className="grid grid-cols-2 gap-2.5"><Field label="State"><Input value={fields.state} onChange={(e) => setFields({ ...fields, state: e.target.value })} className="!px-3" /></Field><Field label="GSTIN (optional)"><Input value={fields.gstin} onChange={(e) => setFields({ ...fields, gstin: e.target.value })} className="!px-3" /></Field></div>
            </div>
          )}
        </Card>

        <section>
          <Heading>Items</Heading>
          <div className="space-y-2">
            {lines.map((l) => (
              <Card key={l.productId} className="space-y-2.5 !px-3.5 !py-3">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1"><p className="text-[15px] font-bold leading-tight text-slate-900">{l.name}</p><p className={`mt-0.5 text-[13px] ${Number(l.quantity) > l.stock ? 'font-semibold text-danger-700' : 'text-slate-500'}`}>{num(l.stock)} {l.unit} in stock</p></div>
                  <div className="flex shrink-0 items-center">
                    <button type="button" aria-label={Number(l.quantity) > 1 ? `One less ${l.name}` : `Remove ${l.name}`} onClick={() => (Number(l.quantity) > 1 ? update(l.productId, { quantity: Number(l.quantity) - 1 }) : setLines(lines.filter((x) => x !== l)))} className="tap flex items-center justify-center rounded-xl bg-brand-50 text-brand-600">{Number(l.quantity) > 1 ? <Minus className="h-5 w-5" strokeWidth={2.6} /> : <X className="h-5 w-5" strokeWidth={2.4} />}</button>
                    <input aria-label={`Quantity of ${l.name}`} type="number" inputMode="decimal" min="1" step="any" value={l.quantity} onFocus={(e) => e.target.select()} onChange={(e) => update(l.productId, { quantity: e.target.value })} className="tap !min-w-0 w-11 bg-transparent text-center text-base font-bold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
                    <button type="button" aria-label={`One more ${l.name}`} onClick={() => update(l.productId, { quantity: Number(l.quantity || 0) + 1 })} className="tap flex items-center justify-center rounded-xl bg-brand-600 text-white"><Plus className="h-5 w-5" strokeWidth={2.6} /></button>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-sm text-slate-600"><label className="flex items-center gap-2">₹<Input aria-label={`Price of one ${l.name}, before GST`} type="number" inputMode="decimal" min="0" step="0.01" placeholder="Price" value={l.unitPrice} onChange={(e) => update(l.productId, { unitPrice: e.target.value })} className="!w-28 !px-3" />each</label><strong className="ml-auto text-slate-900">{l.unitPrice ? inr(amount(l)) : ''}</strong></div>
                <details className="text-sm"><summary className="flex min-h-8 cursor-pointer items-center text-[13px] text-slate-500">GST {l.gstRate || 0}% · HSN {l.hsnCode}<span className="ml-2 font-semibold text-brand-600 underline">Change</span></summary><div className="grid grid-cols-2 gap-2.5 pt-1"><Field label="GST %"><Input type="number" min="0" step="0.01" value={l.gstRate} onChange={(e) => update(l.productId, { gstRate: e.target.value })} className="!px-3" /></Field><Field label="HSN code"><Input value={l.hsnCode} onChange={(e) => update(l.productId, { hsnCode: e.target.value })} className="!px-3" /></Field></div></details>
              </Card>
            ))}
            <button type="button" onClick={() => setAdding(true)} className="tap flex w-full items-center justify-center gap-2 rounded-[14px] border-[1.5px] border-dashed border-brand-600 text-[15px] font-semibold text-brand-600 hover:bg-brand-50"><Plus aria-hidden="true" className="h-5 w-5" />Add item or scan</button>
          </div>
        </section>

        {ops && <>
          <section><Heading>Order came from</Heading><Chips label="Order came from" options={SOURCES} value={source} onChange={setSource} /></section>
          <section>
            <Heading>Invoice from</Heading>
            {companies.length > 3 ? <Select aria-label="Invoice from" value={entityId} onChange={(e) => setEntityPick(e.target.value)}><option value="">Choose a company</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.legal_name}</option>)}</Select>
              : companies.length > 0 ? <SegmentedControl options={companies.map((c) => ({ value: c.id, label: c.legal_name }))} value={entityId} onChange={setEntityPick} className="md:!w-full" />
              : entities.data && <p className="text-sm text-danger-700">No company is set up yet. An owner can add one in Companies.</p>}
            <p className="mt-2 flex items-center gap-2 text-[13px] text-slate-500"><span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-ok-600" />Prepaid only. Mark paid once the payment is received.</p>
          </section>
        </>}
        <Field label="Note (optional)"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Delivery instructions" /></Field>
      </div>

      <ActionBar outside className="space-y-3">
        <p className="flex items-baseline justify-between gap-3"><span className="text-sm text-slate-500">Total · {num(units)} item{units === 1 ? '' : 's'}{tax > 0 && `, with ${inr(tax)} GST`}</span><strong className="text-2xl">{inr(subtotal + tax)}</strong></p>
        <Button type="submit" size="lg" className="w-full" disabled={saving}>{saving ? 'Saving…' : 'Create order'}<ArrowRight aria-hidden="true" className="h-5 w-5 text-gold" /></Button>
      </ActionBar>

      <Sheet open={adding} onClose={() => setAdding(false)} title="Add an item">
        <div className="space-y-4"><ProductPicker value="" label="Product" autoFocus onPick={addProduct} /><CodeScanner cameraOnly onCode={onCode} /></div>
      </Sheet>
    </form>
  )
}
