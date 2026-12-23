-- PHASE 0, BLOCK 0 — READ-ONLY. Row counts to check your CSV exports against.
-- Paste into its own SQL Editor tab and Run. Changes nothing.
-- Each CSV must have exactly this many data rows (header not counted).
-- "worth_exporting" = no means empty, or it can be re-read from Shopify.
select t.table_name, t.row_count,
       case when t.row_count = 0 then 'no (empty)' when t.resync then 'optional (re-syncs from Shopify)' else 'YES' end as worth_exporting
from (
  select 1 as o, 'team_members' as table_name, (select count(*) from team_members) as row_count, false as resync
  union all select 2, 'products',            (select count(*) from products), false
  union all select 3, 'movements',           (select count(*) from movements), false
  union all select 4, 'daily_order_counts',  (select count(*) from daily_order_counts), false
  union all select 5, 'customers',           (select count(*) from customers), false
  union all select 6, 'invoices',            (select count(*) from invoices), false
  union all select 7, 'invoice_items',       (select count(*) from invoice_items), false
  union all select 8, 'suppliers',           (select count(*) from suppliers), false
  union all select 9, 'purchase_orders',     (select count(*) from purchase_orders), false
  union all select 10, 'couriers',           (select count(*) from couriers), false
  union all select 11, 'shipments',          (select count(*) from shipments), false
  union all select 12, 'shopify_sku_map',    (select count(*) from shopify_sku_map), false
  union all select 13, 'shopify_settings',   (select count(*) from shopify_settings), false
  union all select 14, 'shopify_orders',     (select count(*) from shopify_orders), true
  union all select 15, 'shopify_order_items',(select count(*) from shopify_order_items), true
) t
order by t.o;
