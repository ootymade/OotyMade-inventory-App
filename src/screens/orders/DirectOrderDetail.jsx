import { useCallback, useEffect, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import {
  getInvoiceWithItems,
  confirmDirectOrder,
  deleteDraftOrder,
  updateShipment,
  listCouriers,
  getShipment,
  setShipment,
  buildTrackingUrl,
  buildWhatsAppShipmentMessage,
} from '../../db/storage.js'
import { useRealtimeRefresh } from '../../db/useRealtimeRefresh.js'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { useToast } from '../../context/ToastContext.jsx'
import { downloadInvoicePdf, invoicePdfBlob, invoiceFilename } from '../../lib/invoicePdf.js'
import { PageHeader, Card, StatusBadge, Button, Input, Select, Field, Spinner, EmptyState, getStatusMeta } from '../../components/ui.jsx'
import { DownloadIcon, TrashIcon, PackageCheckIcon } from '../../components/icons.jsx'
import OrderOps, { PaymentBadge } from '../../components/OrderOps.jsx'
import { useEntities } from '../ops/Invoices.jsx'
import { rpc } from '../../db/ops.js'
import { normPhone } from '../../lib/phone.js'
import OrderNotes from '../../components/OrderNotes.jsx'
import { fmtDateTime } from '../../lib/format.js'

const OTHER_COURIER = '__other__'

const REALTIME_TABLES = ['invoices', 'invoice_items']

export default function DirectOrderDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { member, can } = useTeamMember()
  const ops = member.opsLevel >= 3
  const readable = can('invoices.draft')
  const entities = useEntities(ops && readable)
  const { push } = useToast()

  const [data, setData] = useState(null)
  const [notFound, setNotFound] = useState(false)
  const [busy, setBusy] = useState(false)
  const [couriers, setCouriers] = useState([])
  const [shipment, setShipmentState] = useState(null)
  const [courierChoice, setCourierChoice] = useState('')
  const [courierOther, setCourierOther] = useState('')
  const [tracking, setTracking] = useState('')

  const load = useCallback(async () => {
    if (!readable) return
    const result = await getInvoiceWithItems(id)
    if (!result) {
      setNotFound(true)
      return
    }
    setData(result)
    const existing = await getShipment({ invoiceId: id })
    setShipmentState(existing)
    if (existing) setTracking(existing.trackingNumber)
  }, [id, readable])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    listCouriers().then(setCouriers)
  }, [])

  useEffect(() => {
    if (!shipment || couriers.length === 0) return
    const match = couriers.find((c) => c.name.toLowerCase() === shipment.courierName.toLowerCase())
    if (match) {
      setCourierChoice(match.name)
    } else {
      setCourierChoice(OTHER_COURIER)
      setCourierOther(shipment.courierName)
    }
  }, [shipment, couriers])

  useRealtimeRefresh(REALTIME_TABLES, load)

  // Operations see what to pack, never the prices.
  if (!readable) return <Navigate to={`/pack/direct/${id}`} replace />

  if (notFound) {
    return (
      <div>
        <PageHeader title="Order" back />
        <EmptyState title="Order not found" />
      </div>
    )
  }

  if (!data) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner className="h-6 w-6 text-brand-600" />
      </div>
    )
  }

  const { invoice, items } = data
  const isDraft = invoice.status === 'draft'
  const isCancelled = invoice.status === 'cancelled'
  const entity = entities.data?.find((e) => e.id === invoice.entityId)
  const pdf = { invoice, items, entity }
  const canShip = can('orders.pack') && !isCancelled
  const trackingUrl = shipment ? buildTrackingUrl(shipment.courierName, shipment.trackingNumber, couriers) : ''

  const togglePaid = async () => {
    setBusy(true)
    try {
      await rpc('set_invoice_paid', { p_invoice_id: id, p_paid: invoice.paymentStatus !== 'paid' })
      await load()
    } catch (err) {
      push(err.message, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const onConfirm = async () => {
    if (!confirm('Confirm this order? This assigns a GST invoice number and deducts stock — it cannot be undone.')) return
    setBusy(true)
    try {
      await confirmDirectOrder(id, member)
      push('Order confirmed — GST invoice generated', { tone: 'success' })
      await load()
    } catch (err) {
      push(err.message, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const onDelete = async () => {
    if (!confirm('Delete this draft order?')) return
    try {
      await deleteDraftOrder(id)
      push('Draft deleted')
      navigate('/orders', { replace: true })
    } catch (err) {
      push(err.message, { tone: 'error' })
    }
  }

  const saveShipment = async () => {
    const courierName = courierChoice === OTHER_COURIER ? courierOther.trim() : courierChoice
    if (!courierName || !tracking.trim()) {
      push('Pick a courier and enter the tracking number', { tone: 'error' })
      return
    }
    setBusy(true)
    try {
      const saved = await setShipment({ invoiceId: id, courierName, trackingNumber: tracking.trim() })
      setShipmentState(saved)
      push('Tracking saved', { tone: 'success' })
    } catch (err) {
      push(err.message, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const copyWhatsAppMessage = async () => {
    if (!shipment) return
    const trackingUrl = buildTrackingUrl(shipment.courierName, shipment.trackingNumber, couriers)
    const message = buildWhatsAppShipmentMessage({
      customerName: invoice.customerName,
      orderNumber: invoice.invoiceRef,
      courierName: shipment.courierName,
      trackingNumber: shipment.trackingNumber,
      trackingUrl,
    })
    try {
      await navigator.clipboard.writeText(message)
      push('WhatsApp message copied', { tone: 'success' })
    } catch {
      push('Could not copy — your browser may be blocking clipboard access', { tone: 'error' })
    }
  }

  const setStatus = async (status) => {
    setBusy(true)
    try {
      await updateShipment(id, { status })
      push(`Marked as ${getStatusMeta('direct', status).label.toLowerCase()}`, { tone: 'success' })
      await load()
    } catch (err) {
      push(err.message, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const onDownload = () => downloadInvoicePdf(pdf)

  const onShare = async () => {
    try {
      const blob = await invoicePdfBlob(pdf)
      const file = new File([blob], invoiceFilename(invoice), { type: 'application/pdf' })
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        const trackLine = shipment ? `\nTrack my order: ${shipment.courierName} — ${shipment.trackingNumber}` : ''
        await navigator.share({
          files: [file],
          title: invoice.kind === 'gst' ? `Invoice ${invoice.invoiceRef}` : 'Proforma Invoice',
          text: `Here's your ${invoice.kind === 'gst' ? 'invoice' : 'quote'} from OotyMade.${trackLine}`,
        })
      } else {
        onDownload()
        push('Direct sharing isn’t supported here — downloaded the PDF instead', { tone: 'warn' })
      }
    } catch (err) {
      if (err?.name !== 'AbortError') push('Could not share the PDF', { tone: 'error' })
    }
  }

  return (
    <div className="pb-8">
      <PageHeader
        title={invoice.customerName}
        back
        right={
          isDraft && (
            <Button variant="ghost" size="icon" onClick={onDelete} aria-label="Delete draft">
              <TrashIcon className="h-5 w-5 text-danger-600" />
            </Button>
          )
        }
      />

      <div className="space-y-4 px-5 pt-4">
        <div className="flex items-center justify-between">
          <StatusBadge kind="direct" value={invoice.status} />
          <span className="text-sm text-slate-400">
            {invoice.kind === 'gst' ? invoice.invoiceRef : 'Proforma'} · {fmtDateTime(invoice.createdAt)}
          </span>
        </div>

        {ops && (
          <Card className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <span className="min-w-0">
              <span className="block font-semibold text-slate-800">{entity?.legal_name || (entities.data ? 'No company chosen' : '')}</span>
              {invoice.source && <span className="text-slate-600">Came by {invoice.source === 'Shop visit' ? 'walk-in' : invoice.source}</span>}
            </span>
            <span className="flex items-center gap-2">
              <PaymentBadge label={invoice.paymentStatus === 'paid' ? 'Paid' : 'Payment pending'} />
              {can('invoices.confirm') && !isCancelled && (
                <Button size="sm" variant="outline" onClick={togglePaid} disabled={busy}>
                  {invoice.paymentStatus === 'paid' ? 'Mark unpaid' : 'Mark paid'}
                </Button>
              )}
            </span>
          </Card>
        )}

        <OrderOps
          invoiceId={id}
          onChange={load}
          order={{
            draft: isDraft,
            done: isCancelled || invoice.status === 'delivered',
            toPack: invoice.status === 'confirmed' && !invoice.packedAt,
            shipped: ['shipped', 'delivered'].includes(invoice.status),
            paymentLabel: '',
            phoneKey: normPhone(invoice.customerPhone),
            vars: { name: invoice.customerName, order: invoice.invoiceRef, courier: shipment?.courierName, awb: shipment?.trackingNumber, link: trackingUrl },
          }}
        />

        <Card className="space-y-1 text-sm">
          <p className="font-semibold text-slate-800">{invoice.customerName}</p>
          {invoice.customerPhone && <p className="text-slate-500">{invoice.customerPhone}</p>}
          {invoice.customerAddress && <p className="text-slate-500">{invoice.customerAddress}</p>}
          <p className="text-slate-400">{invoice.customerState}{invoice.customerGstin && ` · GSTIN ${invoice.customerGstin}`}</p>
        </Card>

        <Card className="divide-y divide-slate-100 !p-0">
          {items.map((it) => (
            <div key={it.id} className="flex items-center justify-between px-4 py-3 text-sm">
              <div className="min-w-0">
                <p className="truncate font-medium text-slate-800">{it.name}</p>
                <p className="text-xs text-slate-400">
                  HSN {it.hsnCode} · {it.quantity} × ₹{it.unitPrice.toFixed(2)}
                </p>
              </div>
              <span className="shrink-0 font-semibold text-slate-700">₹{it.lineTotal.toFixed(2)}</span>
            </div>
          ))}
        </Card>

        <Card className="space-y-1 text-sm">
          <div className="flex justify-between">
            <span className="text-slate-400">Subtotal</span>
            <span className="font-medium text-slate-700">₹{invoice.subtotal.toFixed(2)}</span>
          </div>
          {invoice.cgst > 0 && (
            <div className="flex justify-between">
              <span className="text-slate-400">CGST</span>
              <span className="font-medium text-slate-700">₹{invoice.cgst.toFixed(2)}</span>
            </div>
          )}
          {invoice.sgst > 0 && (
            <div className="flex justify-between">
              <span className="text-slate-400">SGST</span>
              <span className="font-medium text-slate-700">₹{invoice.sgst.toFixed(2)}</span>
            </div>
          )}
          {invoice.igst > 0 && (
            <div className="flex justify-between">
              <span className="text-slate-400">IGST</span>
              <span className="font-medium text-slate-700">₹{invoice.igst.toFixed(2)}</span>
            </div>
          )}
          <div className="flex justify-between border-t border-slate-100 pt-1 text-base font-bold text-slate-900">
            <span>Total</span>
            <span>₹{invoice.total.toFixed(2)}</span>
          </div>
        </Card>

        {isDraft && !can('invoices.confirm') && <p className="text-sm text-slate-600">A manager, admin or owner confirms this order.</p>}
        {isDraft ? can('invoices.confirm') && (
          <Button className="w-full" size="lg" onClick={onConfirm} disabled={busy}>
            {busy ? <Spinner className="h-4 w-4" /> : 'Confirm & generate GST invoice'}
          </Button>
        ) : (
          <>
            {!canShip && shipment && <Card className="text-sm">{shipment.courierName}, {shipment.trackingNumber}{trackingUrl && <a className="ml-3 font-semibold text-brand-600 underline" href={trackingUrl} target="_blank" rel="noreferrer">Track</a>}</Card>}
            {canShip && <Card className="space-y-3">
              <p className="text-sm font-semibold text-slate-700">Shipment tracking</p>
              <Field label="Courier">
                <Select value={courierChoice} onChange={(e) => setCourierChoice(e.target.value)}>
                  <option value="">Pick a courier…</option>
                  {couriers.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                  <option value={OTHER_COURIER}>Other</option>
                </Select>
              </Field>
              {courierChoice === OTHER_COURIER && (
                <Field label="Courier name">
                  <Input value={courierOther} onChange={(e) => setCourierOther(e.target.value)} />
                </Field>
              )}
              <Field label="Tracking number">
                <Input value={tracking} onChange={(e) => setTracking(e.target.value)} />
              </Field>
              <Button variant="outline" size="sm" onClick={saveShipment} disabled={busy}>
                Save tracking details
              </Button>
              {shipment && (
                <div className="flex gap-2">
                  {buildTrackingUrl(shipment.courierName, shipment.trackingNumber, couriers) ? (
                    <Button
                      as="a"
                      href={buildTrackingUrl(shipment.courierName, shipment.trackingNumber, couriers)}
                      target="_blank"
                      rel="noreferrer"
                      size="sm"
                      className="flex-1"
                    >
                      Track
                    </Button>
                  ) : (
                    <p className="flex-1 self-center text-xs text-slate-400">No tracking link known for this courier.</p>
                  )}
                  <Button size="sm" variant="outline" className="flex-1" onClick={copyWhatsAppMessage}>
                    Copy WhatsApp message
                  </Button>
                </div>
              )}
              {invoice.status === 'confirmed' && (
                <Button size="sm" onClick={() => setStatus('shipped')} disabled={busy}>
                  <PackageCheckIcon className="h-4 w-4" /> Mark as shipped
                </Button>
              )}
              {invoice.status === 'shipped' && (
                <Button size="sm" onClick={() => setStatus('delivered')} disabled={busy}>
                  <PackageCheckIcon className="h-4 w-4" /> Mark as delivered
                </Button>
              )}
            </Card>}

            <div className="grid grid-cols-2 gap-3">
              <Button variant="outline" onClick={onDownload}>
                <DownloadIcon className="h-5 w-5" /> Download PDF
              </Button>
              <Button onClick={onShare}>Share via WhatsApp</Button>
            </div>
          </>
        )}

        {isDraft && (
          <div className="grid grid-cols-2 gap-3">
            <Button variant="outline" onClick={onDownload}>
              <DownloadIcon className="h-5 w-5" /> Download quote
            </Button>
            <Button variant="outline" onClick={onShare}>
              Share quote
            </Button>
          </div>
        )}

        <OrderNotes invoiceId={id} />
      </div>
    </div>
  )
}
