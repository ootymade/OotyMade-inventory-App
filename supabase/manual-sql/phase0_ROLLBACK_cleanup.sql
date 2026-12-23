-- PHASE 0 ROLLBACK — puts back every row that block 1 removed, from the
-- private app_backup schema. Paste into its own SQL Editor tab and Run.
-- Not restored: the empty-purpose _ddl_probe table.
-- The backup is kept. Once you are sure you will not need it, remove it with:
--   drop schema app_backup cascade;
begin;

insert into public.shopify_orders select * from app_backup.shopify_orders on conflict do nothing;
insert into public.shopify_order_items select * from app_backup.shopify_order_items on conflict do nothing;
insert into public.couriers select * from app_backup.couriers on conflict do nothing;
insert into public.shipments select * from app_backup.shipments on conflict do nothing;

commit;

select 'PHASE 0 ROLLED BACK' as status,
       (select count(*) from public.shopify_orders o join app_backup.shopify_orders b using (id)) as orders_restored,
       (select count(*) from app_backup.shopify_orders) as orders_expected;
