import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  getPurchaseOrder,
  getSupplier,
  listProducts,
  updatePurchaseOrderStatus,
  receivePurchaseOrder,
  deletePurchaseOrder,
} from '../../db/storage.js'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { useRealtimeRefresh } from '../../db/useRealtimeRefresh.js'
import { rpc } from '../../db/ops.js'
import { fmtDate, inr } from '../../lib/format.js'
import { PageHeader, Card, Badge, Field, StatusBadge, Button, Input, Spinner, EmptyState } from '../../components/ui.jsx'
import { TrashIcon, PackageCheckIcon } from '../../components/icons.jsx'

const REALTIME_TABLES = ['purchase_orders', 'products']

export default function PODetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { member, can } = useTeamMember()
  const ops = member.opsLevel >= 3
  const showCost = can('cost.view')
  const canEdit = can('purchasing.edit')
  const [batch, setBatch] = useState({})
  const [receiveNote, setReceiveNote] = useState('')
  const setB = (pid, patch) => setBatch((b) => ({ ...b, [pid]: { ...b[pid], ...patch } }))
  const { push } = useToast()

  const [po, setPo] = useState(null)
  const [supplier, setSupplier] = useState(null)
  const [products, setProducts] = useState({})
  const [receiveMode, setReceiveMode] = useState(false)
  const [receiveQty, setReceiveQty] = useState({})
  const [busy, setBusy] = useState(false)
  const [notFound, setNotFound] = useState(false)

  const load = useCallback(async () => {
    const order = await getPurchaseOrder(id)
    if (!order) {
      setNotFound(true)
      return
    }
    setPo(order)
    setSupplier(await getSupplier(order.supplierId))
    const allProducts = await listProducts()
    const map = {}
    allProducts.forEach((p) => (map[p.id] = p))
    setProducts(map)
    const initial = {}
    order.items.forEach((it) => {
      initial[it.productId] = Math.max(0, it.qtyOrdered - it.qtyReceived)
    })
    setReceiveQty(initial)
  }, [id])

  useEffect(() => {
    load()
  }, [load])

  // Skip auto-refresh while actively entering receive quantities, so an
  // unrelated change elsewhere doesn't wipe out in-progress input.
  useRealtimeRefresh(REALTIME_TABLES, () => {
    if (!receiveMode) load()
  })

  if (notFound) {
    return (
      <div>
        <PageHeader title="Purchase order" back />
        <EmptyState title="Not found" subtitle="It may have been deleted" />
      </div>
    )
  }

  if (!po) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner className="h-6 w-6 text-brand-600" />
      </div>
    )
  }

  const totalCost = po.items.reduce((s, i) => s + i.qtyOrdered * i.unitCost, 0)
  const canMarkOrdered = canEdit && po.status === 'draft'
  const canReceive = can('stock.change') && (po.status === 'ordered' || po.status === 'partially_received')

  const markOrdered = async () => {
    setBusy(true)
    try {
      await updatePurchaseOrderStatus(id, 'ordered')
      push('Marked as ordered', { tone: 'success' })
      await load()
    } catch (err) {
      push(err.message, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const submitReceive = async () => {
    const received = Object.entries(receiveQty)
      .filter(([, qty]) => Number(qty) > 0)
      .map(([productId, qty]) => ({ productId, qty: Number(qty) }))
    if (!received.length) {
      push('Enter at least one quantity to receive', { tone: 'error' })
      return
    }
    setBusy(true)
    try {
      const updated = ops
        ? await rpc('receive_po_with_batches', { p_po_id: id, p_lines: received.map((r) => ({ ...r, ...batch[r.productId] })), p_note: receiveNote })
        : await receivePurchaseOrder(id, received, member)
      push(
        updated.status === 'received' ? 'Purchase order fully received' : 'Items received, stock updated',
        { tone: 'success' },
      )
      setReceiveMode(false)
      await load()
    } catch (err) {
      push(err.message, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const onDelete = async () => {
    if (!confirm('Delete this purchase order? This cannot be undone.')) return
    try {
      await deletePurchaseOrder(id)
      push('Purchase order deleted')
      navigate('/purchase-orders')
    } catch (err) {
      push(err.message, { tone: 'error' })
    }
  }

  return (
    <div className="pb-8">
      <PageHeader
        title={supplier?.name || 'Purchase order'}
        back
        right={
          canMarkOrdered && (
            <Button variant="ghost" size="icon" onClick={onDelete} aria-label="Delete">
              <TrashIcon className="h-5 w-5 text-danger-600" />
            </Button>
          )
        }
      />

      <div className="space-y-4 px-5 pt-4">
        <div className="flex items-center justify-between">
          <StatusBadge kind="po" value={po.status} />
          <span className="text-sm text-slate-400">
            {fmtDate(po.createdAt)}
          </span>
        </div>

        {po.note && (
          <Card className="text-sm text-slate-600">
            <p className="mb-1 text-xs font-semibold text-slate-400">Note</p>
            {po.note}
          </Card>
        )}

        <Card className="divide-y divide-slate-100 !p-0">
          {po.items.map((line) => {
            const product = products[line.productId]
            const remaining = line.qtyOrdered - line.qtyReceived
            return (
              <div key={line.productId} className="px-4 py-3">
                <div className="flex items-center justify-between">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-800">{product?.name || 'Unknown product'}</p>
                    <p className="text-xs text-slate-400">
                      {line.qtyReceived}/{line.qtyOrdered} received{showCost && ` · ${inr(line.unitCost)} each`}
                    </p>
                  </div>
                  {remaining > 0 ? (
                    <Badge tone="warn">{remaining} left</Badge>
                  ) : (
                    <Badge tone="ok">Complete</Badge>
                  )}
                </div>
                {receiveMode && remaining > 0 && (
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <Field label="Received now"><Input
                      type="number"
                      min="0"
                      max={remaining}
                      value={receiveQty[line.productId] ?? ''}
                      onChange={(e) =>
                        setReceiveQty((q) => ({ ...q, [line.productId]: e.target.value }))
                      }
                    /></Field>
                    {ops && <>
                      <Field label="Batch number"><Input value={batch[line.productId]?.batchNo || ''} onChange={(e) => setB(line.productId, { batchNo: e.target.value })} /></Field>
                      <Field label="Made on"><Input type="date" value={batch[line.productId]?.madeOn || ''} onChange={(e) => setB(line.productId, { madeOn: e.target.value })} /></Field>
                      <Field label="Best before"><Input type="date" value={batch[line.productId]?.bestBefore || ''} onChange={(e) => setB(line.productId, { bestBefore: e.target.value })} /></Field>
                    </>}
                  </div>
                )}
              </div>
            )
          })}
        </Card>

        {showCost && <Card className="flex items-center justify-between">
          <span className="text-sm font-medium text-slate-500">Expected total</span>
          <span className="text-lg font-bold text-slate-900">{inr(totalCost, 2)}</span>
        </Card>}
        {ops && receiveMode && <Field label="Note, such as damaged or short items"><Input value={receiveNote} onChange={(e) => setReceiveNote(e.target.value)} /></Field>}

        {canMarkOrdered && (
          <Button className="w-full" size="lg" onClick={markOrdered} disabled={busy}>
            {busy ? <Spinner className="h-4 w-4" /> : 'Mark as ordered'}
          </Button>
        )}

        {canReceive && !receiveMode && (
          <Button className="w-full" size="lg" onClick={() => setReceiveMode(true)}>
            <PackageCheckIcon className="h-5 w-5" /> Receive items
          </Button>
        )}

        {canReceive && receiveMode && (
          <div className="grid grid-cols-2 gap-3">
            <Button variant="outline" onClick={() => setReceiveMode(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={submitReceive} disabled={busy}>
              {busy ? <Spinner className="h-4 w-4" /> : 'Confirm receipt'}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
