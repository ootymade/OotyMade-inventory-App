import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { useTeamMember } from '../../context/TeamMemberContext.jsx'
import { Card, InlineNotice, PageHeader } from '../../components/ui.jsx'

// [address, title, what it is, permission, needs the operations SQL up to block]
const GROUPS = [
  ['Daily work', [
    ['/daily-orders', 'Daily orders', 'Marketplace order counts', 'counts.edit'], ['/tracking', 'Tracking board', 'Every parcel by stage', 'orders.pack'], ['/direct-orders', 'Direct orders', 'All direct and WhatsApp orders', 'invoices.draft'],
    ['/labels', 'Address labels', 'Print a batch on A4', 'orders.pack', 3], ['/batches', 'Batches and expiry', '', 'stock.view', 3], ['/consignments', 'Consignments', 'Blinkit and Amazon FBA', 'purchasing.view', 3], ['/reorder', 'Reorder suggestions', '', 'purchasing.view', 3], ['/suppliers', 'Suppliers', '', 'purchasing.view'], ['/message-templates', 'WhatsApp templates', '', 'orders.manage', 3],
  ]],
  ['Control', [
    ['/audit-log', 'Audit log', 'Who did what, and when', 'audit.view', 1], ['/sync-health', 'Sync health', 'Shopify sync, payments not captured', 'settings.edit', 3], ['/rules', 'Rules and automation', 'Limits, approvals, daily check', 'settings.edit', 3], ['/companies', 'Companies', 'GSTIN and invoice numbers', 'settings.edit', 3], ['/documents', 'Licences and certificates', 'With expiry dates', 'settings.edit', 3],
    ['/courier-settings', 'Couriers', 'Names and tracking links', 'approvals.admin'], ['/shopify-sku-mapping', 'Shopify SKU links', 'Connect Shopify items to stock', 'approvals.admin'], ['/data-sync', 'Export and import data', 'Backup, or add many products', 'approvals.admin'],
  ]],
  ['You', [['/team-board', 'Team board', 'Notices', 'orders.view'], ['/change-password', 'Change password', '', 'orders.view']]],
]

export default function More() {
  const { member, can } = useTeamMember()
  return (
    <div>
      <PageHeader title={['owner', 'admin'].includes(member.accessRole) && member.opsLevel >= 3 ? 'Settings' : 'More'} />
      <div className="space-y-6 px-5 py-2">
        {member.isAdmin && member.opsLevel < 3 && <InlineNotice title="Some new features are waiting for a database update">Packing checks, returns, follow-ups, approvals and reports appear by themselves once the operations app SQL has been applied in Supabase.</InlineNotice>}
        {GROUPS.map(([title, rows]) => {
          const shown = rows.filter(([, , , perm, level = 0]) => member.opsLevel >= level && can(perm))
          return shown.length > 0 && (
            <section key={title}><h2 className="mb-2 text-[15px] font-bold text-slate-900">{title}</h2>
              <Card className="grid overflow-hidden !p-0 md:grid-cols-2">{shown.map(([to, name, sub]) => <Link key={to} to={to} className="tap flex items-center gap-3 border-b border-slate-100 px-4 py-3 hover:bg-brand-50"><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-slate-800">{name}</span>{sub && <span className="block text-xs text-slate-500">{sub}</span>}</span><ChevronRight className="h-5 w-5 text-slate-300" /></Link>)}</Card>
            </section>
          )
        })}
      </div>
    </div>
  )
}
