// The permission matrix, mirrored from perm_roles() in
// supabase/manual-sql/ops_app_block1_foundation.sql. The database enforces it;
// this copy only decides which menus and buttons to show.
const MATRIX = {
  'orders.view': 'owner admin manager operations sales',
  'orders.pack': 'owner admin manager operations',
  'orders.manage': 'owner admin manager',
  'orders.value': 'owner admin manager',
  'customers.view': 'owner admin manager sales',
  'customers.all': 'owner admin manager',
  'returns.handle': 'owner admin manager operations',
  'approvals.decide': 'owner admin manager',
  'approvals.admin': 'owner admin',
  'stock.view': 'owner admin manager operations sales',
  'stock.change': 'owner admin operations',
  'stock.request': 'owner admin manager operations',
  'products.edit': 'owner admin operations',
  'purchasing.view': 'owner admin manager operations',
  'purchasing.edit': 'owner admin',
  'invoices.draft': 'owner admin manager sales',
  'invoices.confirm': 'owner admin manager',
  'counts.edit': 'owner admin manager operations',
  'reports.view': 'owner admin manager',
  'users.manage': 'owner admin',
  'audit.view': 'owner admin',
  'settings.edit': 'owner admin',
}

export const ROLES = [
  { value: 'owner', label: 'Owner' },
  { value: 'admin', label: 'Admin' },
  { value: 'manager', label: 'Manager' },
  { value: 'operations', label: 'Operations' },
  { value: 'sales', label: 'Sales and office' },
]
export const roleLabel = (r) => ROLES.find((x) => x.value === r)?.label || r

// Until the operations SQL is applied, everyone keeps exactly what they could
// do before; only these three depend on the new role from block 1 onwards.
const FROM_BLOCK_1 = ['users.manage', 'audit.view', 'settings.edit']
const LEGACY_ADMIN_ONLY = ['orders.value', 'approvals.admin', 'cost.view']

export function can(member, perm) {
  if (!member) return false
  const byRole = perm === 'cost.view'
    ? member.accessRole === 'owner' || (member.accessRole === 'admin' && Boolean(member.settings?.admins_see_cost))
    : (MATRIX[perm] || '').split(' ').includes(member.accessRole)
  if (member.opsLevel >= 3) return byRole
  if (FROM_BLOCK_1.includes(perm)) return member.opsLevel >= 1 && byRole
  return LEGACY_ADMIN_ONLY.includes(perm) ? member.isAdmin : true
}
