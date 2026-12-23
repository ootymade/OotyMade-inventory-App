import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { createPurchaseOrder, listSuppliers, listProducts } from '../../db/storage.js'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { PageHeader, Field, Select, Input, Textarea, Button, Card, Spinner } from '../../components/ui.jsx'
import { PlusIcon, TrashIcon } from '../../components/icons.jsx'

export default function POForm() {
  const navigate = useNavigate()
  const { push } = useToast()
  const { can } = useTeamMember()
  const showCost = can('cost.view')
  const [searchParams] = useSearchParams()

  const [suppliers, setSuppliers] = useState([])
  const [supplierId, setSupplierId] = useState(searchParams.get('supplierId') || searchParams.get('supplier') || '')
  const [availableProducts, setAvailableProducts] = useState([])
  const [lines, setLines] = useState([{ productId: searchParams.get('product') || '', qtyOrdered: searchParams.get('qty') || '', unitCost: '' }])
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    listSuppliers().then(setSuppliers)
  }, [])

  useEffect(() => {
    listProducts().then((all) => {
      setAvailableProducts(all)
      // a line opened from a reorder suggestion starts with the known cost
      setLines((ls) => ls.map((l) => (l.productId && !l.unitCost ? { ...l, unitCost: all.find((p) => p.id === l.productId)?.unitCost || '' } : l)))
    })
  }, [])

  const updateLine = (idx, patch) => {
    setLines((ls) => ls.map((l, i) => (i === idx ? { ...l, ...patch } : l)))
  }

  const addLine = () => setLines((ls) => [...ls, { productId: '', qtyOrdered: '', unitCost: '' }])
  const removeLine = (idx) => setLines((ls) => ls.filter((_, i) => i !== idx))

  const onProductPick = (idx, productId) => {
    const product = availableProducts.find((p) => p.id === productId)
    updateLine(idx, { productId, unitCost: product?.unitCost || '' })
  }

  const mine = (p) => supplierId && p.supplierId === supplierId
  const groups = [
    ['From this supplier', availableProducts.filter(mine)],
    [supplierId ? 'Other products' : 'Products', availableProducts.filter((p) => !mine(p))],
  ]

  const total = lines.reduce((s, l) => s + (Number(l.qtyOrdered) || 0) * (Number(l.unitCost) || 0), 0)

  const submit = async (e) => {
    e.preventDefault()
    const validLines = lines.filter((l) => l.productId && Number(l.qtyOrdered) > 0)
    if (!supplierId) {
      push('Choose a supplier', { tone: 'error' })
      return
    }
    if (!validLines.length) {
      push('Add at least one product with a quantity', { tone: 'error' })
      return
    }
    setSaving(true)
    try {
      const po = await createPurchaseOrder({ supplierId, items: validLines, note })
      push('Purchase order created', { tone: 'success' })
      navigate(`/purchase-orders/${po.id}`)
    } catch (err) {
      push(err.message, { tone: 'error' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <PageHeader title="New purchase order" back />

      <form onSubmit={submit} className="space-y-4 px-5 py-4">
        <Field label="Supplier">
          <Select
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
          >
            <option value="">Select supplier</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>

        <div>
          <p className="mb-2 text-sm font-semibold text-slate-500">Products</p>
          <div className="space-y-3">
            {lines.map((line, idx) => (
              <Card key={idx} className="space-y-2">
                <div className="flex items-center gap-2">
                  <Select aria-label="Product" value={line.productId} onChange={(e) => onProductPick(idx, e.target.value)} className="flex-1">
                    <option value="">Select product</option>
                    {groups.map(([label, items]) => items.length > 0 && (
                      <optgroup key={label} label={label}>
                        {items.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.sku})
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </Select>
                  {lines.length > 1 && (
                    <Button type="button" variant="ghost" size="icon" onClick={() => removeLine(idx)}>
                      <TrashIcon className="h-4.5 w-4.5 text-danger-600" />
                    </Button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    type="number"
                    min="1"
                    aria-label="Quantity"
                    placeholder="Quantity"
                    value={line.qtyOrdered}
                    onChange={(e) => updateLine(idx, { qtyOrdered: e.target.value })}
                  />
                  {showCost && <Input
                    type="number"
                    min="0"
                    step="0.01"
                    aria-label="Unit cost"
                    placeholder="Unit cost (₹)"
                    value={line.unitCost}
                    onChange={(e) => updateLine(idx, { unitCost: e.target.value })}
                  />}
                </div>
              </Card>
            ))}
          </div>
          <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={addLine}>
            <PlusIcon className="h-4 w-4" /> Add another product
          </Button>
        </div>

        <Field label="Note (optional)">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Delivery instructions, terms..." />
        </Field>

        <Card className="flex items-center justify-between">
          <span className="text-sm font-medium text-slate-500">Expected total</span>
          <span className="text-lg font-bold text-slate-900">₹{total.toFixed(2)}</span>
        </Card>

        <Button type="submit" size="lg" className="w-full" disabled={saving}>
          {saving ? <Spinner className="h-4 w-4" /> : 'Create purchase order'}
        </Button>
      </form>
    </div>
  )
}
