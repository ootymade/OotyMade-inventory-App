-- PHASE 0, BLOCK 1 — removes old test data. DELETES ROWS. Export first.
-- Paste into its own SQL Editor tab and Run.
-- Replaces cleanup_courier_shipment_test_rows.sql (do not run both).
--
-- Removes exactly:
--   * the 84 Shopify orders numbered below #16600 (and their line items).
--     Chosen by ORDER NUMBER only. Payment status is never used: 84 orders
--     also happen to be PAID, but 74 of those are real orders to keep.
--   * the two test shipments and the "Admin Test Courier"
--   * the leftover _ddl_probe table
-- The sync skips orders below #16600, so they do not come back.
--
-- Every row is copied to the private app_backup schema first. If anything
-- differs from what was audited, it stops and nothing is changed.
begin;

do $$
declare
  v_n int;
  v_other int;
begin
  if to_regclass('app_backup.shopify_orders') is not null then
    raise exception 'STOP: app_backup.shopify_orders already exists, so this has already been run. Nothing changed.';
  end if;

  select count(*) into v_n from public.shopify_orders
    where order_number ~ '^#\d+$' and substr(order_number, 2)::int < 16600;
  if v_n <> 84 then
    raise exception 'STOP: expected 84 orders below #16600, found %. Nothing changed.', v_n;
  end if;

  select count(*) into v_other
    from public.shipments s join public.shopify_orders o on o.id = s.shopify_order_id
    where o.order_number ~ '^#\d+$' and substr(o.order_number, 2)::int < 16600
      and s.id <> '746bdd4b-3b7d-44e6-9e2d-247ca52b1dd5';
  if v_other > 0 then
    raise exception 'STOP: % real shipment(s) are attached to orders below #16600. Nothing changed.', v_other;
  end if;

  if to_regclass('public.order_notes') is not null then
    execute $q$ select count(*) from public.order_notes n join public.shopify_orders o on o.id = n.shopify_order_id
      where o.order_number ~ '^#\d+$' and substr(o.order_number, 2)::int < 16600 $q$ into v_other;
    if v_other > 0 then
      raise exception 'STOP: % note(s) are attached to orders below #16600. Nothing changed.', v_other;
    end if;
  end if;
end $$;

-- Private: no app role can use this schema.
create schema if not exists app_backup;
revoke all on schema app_backup from public, anon, authenticated;

create table app_backup.shopify_orders as
  select * from public.shopify_orders
  where order_number ~ '^#\d+$' and substr(order_number, 2)::int < 16600;
create table app_backup.shopify_order_items as
  select i.* from public.shopify_order_items i join app_backup.shopify_orders o on o.id = i.order_id;
create table app_backup.shipments as
  select * from public.shipments
  where id in ('746bdd4b-3b7d-44e6-9e2d-247ca52b1dd5', 'fb0a4233-e306-4d47-8524-f048be66bc74');
create table app_backup.couriers as
  select * from public.couriers where id = 'de2db899-8b25-481d-b0a9-fc41e9ab781b';

alter table app_backup.shopify_orders enable row level security;
alter table app_backup.shopify_order_items enable row level security;
alter table app_backup.shipments enable row level security;
alter table app_backup.couriers enable row level security;
revoke all on all tables in schema app_backup from public, anon, authenticated;

delete from public.shipments where id in (select id from app_backup.shipments);
delete from public.couriers where id in (select id from app_backup.couriers);
delete from public.shopify_orders where id in (select id from app_backup.shopify_orders); -- line items go with them
drop table if exists public._ddl_probe;

commit;

select 'PHASE 0 BLOCK 1 APPLIED' as status,
       (select count(*) from app_backup.shopify_orders) as orders_removed,
       (select count(*) from app_backup.shopify_order_items) as items_removed,
       (select count(*) from public.shopify_orders) as orders_remaining;
