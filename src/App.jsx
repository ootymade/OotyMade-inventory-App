import { lazy, Suspense, useState } from 'react'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider, useAuth } from './context/AuthContext.jsx'
import { TeamMemberProvider, useTeamMember } from './context/TeamMemberContext.jsx'
import { ToastProvider } from './context/ToastContext.jsx'
import Shell, { FullScreen } from './components/Shell.jsx'
import { EmptyState } from './components/ui.jsx'
import Login from './screens/onboarding/Login.jsx'
import ResetPassword from './screens/onboarding/ResetPassword.jsx'
import Dashboard from './screens/Dashboard.jsx'
import Home from './screens/ops/Home.jsx'
import Orders from './screens/ops/Orders.jsx'
import OrdersHub from './screens/orders/OrdersHub.jsx'
import More from './screens/more/More.jsx'

const page = (load, name = 'default') => lazy(() => load().then((m) => ({ default: m[name] })))
const packing = () => import('./screens/ops/Packing.jsx')
const dispatch = () => import('./screens/ops/Dispatch.jsx')
const returns = () => import('./screens/ops/Returns.jsx')
const stock = () => import('./screens/ops/Stock.jsx')
const admin = () => import('./screens/ops/Admin.jsx')
const customers = () => import('./screens/ops/Customers.jsx')
const followups = () => import('./screens/ops/FollowUps.jsx')

// [address, screen, permission, operations SQL level it needs]
const ROUTES = [
  ['/more', More],
  ['/tracking', page(() => import('./screens/tracking/TrackingBoard.jsx')), 'orders.pack'],
  ['/inventory', page(() => import('./screens/stock/InventoryHub.jsx')), 'stock.view'],
  ['/movements', page(() => import('./screens/stock/MovementHistory.jsx')), 'stock.view'],
  ['/products', page(() => import('./screens/products/ProductList.jsx')), 'stock.view'],
  ['/products/new', page(() => import('./screens/products/ProductForm.jsx')), 'products.edit'],
  ['/products/:id', page(() => import('./screens/products/ProductDetail.jsx')), 'stock.view'],
  ['/products/:id/edit', page(() => import('./screens/products/ProductForm.jsx')), 'products.edit'],
  ['/stock-move', page(() => import('./screens/stock/StockMove.jsx')), 'stock.request'],
  ['/scan', page(() => import('./screens/scan/Scan.jsx')), 'stock.view'],
  ['/purchase-orders', page(() => import('./screens/po/POList.jsx')), 'purchasing.view'],
  ['/purchase-orders/new', page(() => import('./screens/po/POForm.jsx')), 'purchasing.edit'],
  ['/purchase-orders/:id', page(() => import('./screens/po/PODetail.jsx')), 'purchasing.view'],
  ['/suppliers', page(() => import('./screens/suppliers/SupplierList.jsx')), 'purchasing.view'],
  ['/suppliers/new', page(() => import('./screens/suppliers/SupplierForm.jsx')), 'purchasing.edit'],
  ['/suppliers/:id', page(() => import('./screens/suppliers/SupplierDetail.jsx')), 'purchasing.view'],
  ['/suppliers/:id/edit', page(() => import('./screens/suppliers/SupplierForm.jsx')), 'purchasing.edit'],
  ['/data-sync', page(() => import('./screens/settings/DataSync.jsx')), 'approvals.admin'],
  ['/change-password', page(() => import('./screens/settings/ChangePassword.jsx'))],
  ['/direct-orders', page(() => import('./screens/orders/DirectOrderList.jsx')), 'invoices.draft'],
  ['/direct-orders/new', page(() => import('./screens/orders/DirectOrderForm.jsx')), 'invoices.draft'],
  ['/direct-orders/:id', page(() => import('./screens/orders/DirectOrderDetail.jsx')), 'orders.view'],
  ['/daily-orders', page(() => import('./screens/daily/DailyOrders.jsx')), 'counts.edit'],
  ['/shopify-orders', page(() => import('./screens/shopify/ShopifyOrderList.jsx')), 'orders.view'],
  ['/shopify-orders/:id', page(() => import('./screens/shopify/ShopifyOrderDetail.jsx')), 'orders.view'],
  ['/shopify-sku-mapping', page(() => import('./screens/shopify/ShopifySkuMapping.jsx')), 'approvals.admin'],
  ['/courier-settings', page(() => import('./screens/settings/CourierSettings.jsx')), 'approvals.admin'],
  ['/team-board', page(() => import('./screens/notices/TeamNoticeBoard.jsx'))],
  ['/component-gallery', page(() => import('./screens/dev/ComponentGallery.jsx')), 'approvals.admin'],
  ['/customers', page(customers, 'CustomerList'), 'customers.view', 3],
  ['/customers/:phone', page(customers, 'CustomerDetail'), 'customers.view', 3],
  ['/follow-ups', page(followups, 'FollowUps'), 'customers.view', 3],
  ['/message-templates', page(followups, 'Templates'), 'orders.manage', 3],
  ['/pack', page(packing, 'PackQueue'), 'orders.pack', 3],
  ['/pack/:channel/:id', page(packing, 'PackOrder'), 'orders.pack', 3],
  ['/pack/:channel/:id/courier', page(packing, 'PackCourier'), 'orders.pack', 3],
  ['/labels', page(packing, 'Labels'), 'orders.pack', 3],
  ['/dispatch', page(dispatch, 'Dispatch'), 'orders.pack', 3],
  ['/dispatch/:id', page(dispatch, 'ManifestDetail'), 'orders.pack', 3],
  ['/returns', page(returns, 'Returns'), 'returns.handle', 3],
  ['/returns/new', page(returns, 'ReturnNew'), 'returns.handle', 3],
  ['/returns/:id', page(returns, 'ReturnDetail'), 'returns.handle', 3],
  ['/approvals', page(() => import('./screens/ops/Approvals.jsx')), 'approvals.decide', 3],
  ['/batches', page(stock, 'Batches'), 'stock.view', 3],
  ['/counts', page(stock, 'Counts'), 'stock.request', 3],
  ['/counts/:id', page(stock, 'CountDetail'), 'stock.request', 3],
  ['/consignments', page(stock, 'Consignments'), 'purchasing.view', 3],
  ['/consignments/:id', page(stock, 'ConsignmentDetail'), 'purchasing.view', 3],
  ['/reorder', page(stock, 'Reorder'), 'purchasing.view', 3],
  ['/invoices', page(() => import('./screens/ops/Invoices.jsx')), 'invoices.draft', 3],
  ['/reports', page(() => import('./screens/ops/Reports.jsx')), 'reports.view', 3],
  ['/users', page(admin, 'UsersScreen'), 'users.manage', 1],
  ['/audit-log', page(admin, 'AuditLog'), 'audit.view', 1],
  ['/rules', page(admin, 'Rules'), 'settings.edit', 3],
  ['/companies', page(admin, 'Companies'), 'settings.edit', 3],
  ['/documents', page(admin, 'Documents'), 'settings.edit', 3],
  ['/sync-health', page(admin, 'SyncHealth'), 'settings.edit', 3],
]

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15000, gcTime: 30 * 60000, retry: 1, networkMode: 'always' } },
})

// A new address starts a new screen, so half-finished input (such as items
// already scanned) never carries over from one record to the next.
function Fresh({ Screen }) {
  return <Screen key={useLocation().pathname} />
}

function Guard({ perm, level = 0, children }) {
  const { member, can } = useTeamMember()
  if (member.opsLevel < level) return <EmptyState title="Not set up yet" subtitle="This part needs a database update that has not been applied yet. Ask an owner." />
  if (perm && !can(perm)) return <EmptyState title="You do not have access to this screen" subtitle="Ask an owner or admin if you need it for your work." />
  return children
}

function AppShell() {
  const { member, reload, clearMember } = useTeamMember()
  if (member === undefined) return <FullScreen loading />
  if (member?.error) return <FullScreen title="Could not connect" action={{ label: 'Try again', onClick: reload }}>Check the internet connection and try again.</FullScreen>
  if (member === null) return <FullScreen title="No access" action={{ label: 'Sign out', onClick: clearMember }}>This account is not active. Ask an owner or admin.</FullScreen>
  const ops = member.opsLevel >= 3
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <Shell>
        <Suspense fallback={<div className="h-64" />}>
          <Routes>
            <Route path="/" element={ops ? <Home /> : <Dashboard />} />
            <Route path="/orders" element={ops ? <Orders /> : <OrdersHub />} />
            {ROUTES.map(([path, Screen, perm, level]) => <Route key={path} path={path} element={<Guard key={path} perm={perm} level={level}><Fresh Screen={Screen} /></Guard>} />)}
            <Route path="*" element={<EmptyState title="Page not found" subtitle="Use the menu to find what you need." />} />
          </Routes>
        </Suspense>
      </Shell>
    </BrowserRouter>
  )
}

const RESET_PATH = `${import.meta.env.BASE_URL}reset-password`

function Gate() {
  const { session, recovery } = useAuth()
  const [onReset, setOnReset] = useState(() => window.location.pathname.replace(/\/$/, '') === RESET_PATH)
  if (onReset || recovery) {
    return <ResetPassword onDone={() => { window.history.replaceState(null, '', import.meta.env.BASE_URL); setOnReset(false) }} />
  }
  if (session === undefined) return <FullScreen loading />
  if (!session) { queryClient.clear(); return <Login /> }
  return <TeamMemberProvider key={session.user.id} session={session}><AppShell /></TeamMemberProvider>
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}><ToastProvider><AuthProvider><Gate /></AuthProvider></ToastProvider></QueryClientProvider>
  )
}
