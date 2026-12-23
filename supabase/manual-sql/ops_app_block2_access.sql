-- OPERATIONS APP, BLOCK 2 of 4 — role rules on every existing table, cost
-- prices moved to their own table, order timeline, guards on stock functions.
-- Paste into its own SQL Editor tab and Run.
--
-- RUN ONLY AFTER: ops block 1, the access-control pack (blocks 1-4) and
-- Team Board Stage A (blocks 1-4). It checks, and stops if they are missing.
begin;

do $$ begin
  if to_regclass('public.audit_log') is null then raise exception 'STOP: run ops_app_block1_foundation.sql first.'; end if;
  if to_regprocedure('public.is_team_member(uuid)') is null then raise exception 'STOP: run the access-control pack first.'; end if;
  if to_regclass('public.order_notes') is null then raise exception 'STOP: run Team Board Stage A first.'; end if;
  if to_regclass('public.price_costs') is not null then raise exception 'STOP: block 2 has already been run. Nothing changed.'; end if;
end $$;

-- ---------- cost prices: own table, readable only by people allowed cost ----------
create table price_costs (
  product_id uuid primary key references products(id) on delete cascade deferrable initially deferred,
  unit_cost numeric not null default 0 check (unit_cost >= 0),
  updated_by uuid, updated_at timestamptz not null default now()
);
create table po_costs (
  po_id uuid not null references purchase_orders(id) on delete cascade deferrable initially deferred,
  product_id uuid not null,
  unit_cost numeric not null default 0,
  primary key (po_id, product_id)
);
insert into price_costs (product_id, unit_cost) select id, unit_cost from products where unit_cost > 0;
insert into po_costs (po_id, product_id, unit_cost)
  select p.id, (i->>'productId')::uuid, max((i->>'unitCost')::numeric) from purchase_orders p, jsonb_array_elements(p.items) i
  where coalesce((i->>'unitCost')::numeric, 0) > 0 group by 1, 2;
set constraints all immediate; -- check the copied rows now, so the tables can still be altered below

-- Any cost that arrives through the old columns is moved, never kept there.
create function _move_product_cost() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.unit_cost, 0) <> 0 then
    if auth.uid() is null or can('cost.view') or can('purchasing.edit') then
      insert into price_costs (product_id, unit_cost, updated_by) values (new.id, new.unit_cost, auth.uid())
      on conflict (product_id) do update set unit_cost = excluded.unit_cost, updated_by = excluded.updated_by, updated_at = now();
    end if;
    new.unit_cost := 0;
  end if;
  return new;
end $$;
create trigger move_product_cost before insert or update on products for each row execute function _move_product_cost();

create function _move_po_cost() returns trigger language plpgsql security definer set search_path = public as $$
declare i jsonb; v jsonb := '[]';
begin
  for i in select * from jsonb_array_elements(new.items) loop
    if coalesce((i->>'unitCost')::numeric, 0) > 0 then
      insert into po_costs values (new.id, (i->>'productId')::uuid, (i->>'unitCost')::numeric)
      on conflict (po_id, product_id) do update set unit_cost = excluded.unit_cost;
    end if;
    v := v || jsonb_build_array(i - 'unitCost');
  end loop;
  new.items := v;
  return new;
end $$;
create trigger move_po_cost before insert or update on purchase_orders for each row execute function _move_po_cost();
update products set unit_cost = 0 where unit_cost <> 0;
update purchase_orders set items = items;

create function set_product_cost(p_product_id uuid, p_cost numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _need('cost.view');
  insert into price_costs (product_id, unit_cost, updated_by) values (p_product_id, coalesce(p_cost, 0), auth.uid())
  on conflict (product_id) do update set unit_cost = excluded.unit_cost, updated_by = excluded.updated_by, updated_at = now();
  perform _audit('product.cost_changed', 'products', p_product_id::text); -- the amount is deliberately not logged
end $$;

-- ---------- new columns ----------
create function norm_phone(p text) returns text language sql immutable set search_path = public as $$
  select case when length(regexp_replace(coalesce(p, ''), '\D', '', 'g')) >= 10
    then right(regexp_replace(p, '\D', '', 'g'), 10) else '' end
$$;
alter table shopify_orders add column phone_key text generated always as (norm_phone(customer_phone)) stored;
alter table invoices add column phone_key text generated always as (norm_phone(customer_phone_snapshot)) stored;
create index shopify_orders_phone_idx on shopify_orders (phone_key);
alter table products add column location text not null default '';
alter table products add column last_counted_at timestamptz;
grant update (location) on products to authenticated;

create table legal_entities (
  id uuid primary key default gen_random_uuid(),
  legal_name text not null,
  gstin text not null default '',
  address text not null default '',
  invoice_prefix text not null default '' check (invoice_prefix ~ '^[A-Z0-9]{0,5}$'),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index legal_entities_prefix_idx on legal_entities (invoice_prefix) where invoice_prefix <> '';
create table invoice_series (
  entity_id uuid not null references legal_entities(id), kind text not null, fy text not null,
  last_no integer not null default 0, primary key (entity_id, kind, fy)
);
insert into legal_entities (legal_name, gstin, address) values ('OOTYMADE ONLINE PRIVATE LIMITED', '33AAECO7384G1ZA',
  'D.NO 10/372, C-2, Periya Bikkatty Annai Indra Nagar, Aruvankadu Post, The Nilgiris, Tamil Nadu 643202');

alter table invoices add column entity_id uuid references legal_entities(id);
alter table invoices add column invoice_ref text unique;
alter table invoices add column source text not null default '';
alter table invoices add column payment_status text not null default 'pending' check (payment_status in ('pending','paid'));
alter table invoices add column packed_at timestamptz;

create function _next_ref(p_entity uuid, p_kind text) returns text language plpgsql security definer set search_path = public as $$
declare v_prefix text; v_gstin text; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_y int; v_fy text; v_no int;
begin
  select invoice_prefix, gstin into v_prefix, v_gstin from legal_entities where id = p_entity and active;
  if not found then raise exception 'Choose which company this invoice is from'; end if;
  if v_prefix = '' or v_gstin = '' then
    raise exception 'Set the GSTIN and invoice prefix for this company first (Settings, Companies)';
  end if;
  v_y := extract(year from v_today)::int - case when extract(month from v_today) < 4 then 1 else 0 end;
  v_fy := lpad((v_y % 100)::text, 2, '0') || '-' || lpad(((v_y + 1) % 100)::text, 2, '0');
  insert into invoice_series values (p_entity, p_kind, v_fy, 1)
    on conflict (entity_id, kind, fy) do update set last_no = invoice_series.last_no + 1 returning last_no into v_no;
  return case when p_kind = 'credit' then 'CN' else '' end || v_prefix || '/' || v_fy || '/' || lpad(v_no::text, 3, '0');
end $$;

-- ---------- order timeline, holds and requests ----------
create table order_events (
  id bigint generated always as identity primary key,
  shopify_order_id uuid references shopify_orders(id) on delete cascade,
  invoice_id uuid references invoices(id) on delete cascade,
  at timestamptz not null default now(),
  actor_name text not null default '', event text not null, detail text not null default ''
);
create index order_events_shopify_idx on order_events (shopify_order_id, at);
create index order_events_invoice_idx on order_events (invoice_id, at);

create table order_requests (
  id uuid primary key default gen_random_uuid(),
  shopify_order_id uuid references shopify_orders(id) on delete cascade,
  invoice_id uuid references invoices(id) on delete cascade,
  kind text not null check (kind in ('hold','cancel','address_change','payment_cleared')),
  reason text not null check (btrim(reason) <> ''),
  status text not null default 'open' check (status in ('open','approved','rejected','closed')),
  created_by uuid references team_members(id) on delete set null, created_by_name text not null default '',
  created_at timestamptz not null default now(), closed_at timestamptz,
  check ((shopify_order_id is null) <> (invoice_id is null))
);
create index order_requests_shopify_idx on order_requests (shopify_order_id);

create function _event(p_order uuid, p_invoice uuid, p_event text, p_detail text default '') returns void
language sql security definer set search_path = public as $$
  insert into order_events (shopify_order_id, invoice_id, actor_name, event, detail)
  values (p_order, p_invoice, coalesce(nullif(_my_name(), ''), 'System'), p_event, coalesce(p_detail, ''))
$$;

create function _order_event_trigger() returns trigger language plpgsql security definer set search_path = public as $$
declare v_label text;
begin
  if tg_table_name = 'shopify_orders' then
    v_label := case new.workflow_status when 'new' then 'New' when 'packing' then 'Ready to pack' when 'packed' then 'Packed'
      when 'shipped' then 'Dispatched' else 'Delivered' end;
    perform _event(new.id, null, v_label, coalesce(case when new.workflow_hold_override_at is distinct from old.workflow_hold_override_at
      then 'Payment hold overridden: ' || new.workflow_hold_override_reason end, ''));
    perform _audit('order.status_changed', 'shopify_orders', new.id::text,
      jsonb_build_object('order', new.order_number, 'from', old.workflow_status, 'to', new.workflow_status));
  elsif tg_table_name = 'invoices' then
    perform _event(null, new.id, case new.status when 'draft' then 'Draft' when 'confirmed' then 'Confirmed'
      when 'shipped' then 'Dispatched' when 'delivered' then 'Delivered' else 'Cancelled' end);
  else
    perform _event(new.shopify_order_id, new.invoice_id, 'Courier details saved', new.courier_name || ' ' || new.tracking_number);
  end if;
  return new;
end $$;
create trigger order_event after update of workflow_status on shopify_orders for each row
  when (old.workflow_status is distinct from new.workflow_status) execute function _order_event_trigger();
create trigger order_event after update of status on invoices for each row
  when (old.status is distinct from new.status) execute function _order_event_trigger();
create trigger order_event after insert or update on shipments for each row execute function _order_event_trigger();

-- ---------- audit of table changes ----------
create function _audit_row() returns trigger language plpgsql security definer set search_path = public as $$
declare v_old jsonb; v_new jsonb; v_diff jsonb := '{}'; k text;
  v_skip text[] := '{photo,unit_cost,raw,updated_at,created_at,role}';
begin
  if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(v_new) loop
      if not k = any (v_skip) and v_new->k is distinct from v_old->k then
        v_diff := v_diff || jsonb_build_object(k, jsonb_build_object('from', v_old->k, 'to', v_new->k));
      end if;
    end loop;
    if v_diff = '{}' then return null; end if;
    if tg_table_name = 'products' and (v_diff - 'quantity' - 'has_been_counted' - 'last_counted_at') = '{}' then return null; end if;
  else
    v_diff := coalesce(v_new, v_old) - v_skip;
  end if;
  perform _audit(tg_table_name || '.' || lower(tg_op), tg_table_name, coalesce(v_new, v_old)->>'id', v_diff);
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array '{products,movements,invoices,purchase_orders,suppliers,customers,couriers,legal_entities,order_requests}'::text[] loop
    execute format('create trigger audit_row after insert or update or delete on %I for each row execute function _audit_row()', t);
  end loop;
end $$;

-- ---------- stock: names always come from the signed-in account ----------
create function _stamp_member() returns trigger language plpgsql security definer set search_path = public as $$
declare v record;
begin
  select name, title into v from team_members where id = auth.uid();
  if found then
    if tg_table_name = 'movements' then new.member_name := v.name; new.member_role := v.title;
    elsif tg_table_name = 'invoices' then new.created_by := v.name; new.created_by_role := v.title;
    else new.entered_by := v.name; end if;
  end if;
  return new;
end $$;
create trigger stamp_member before insert on movements for each row execute function _stamp_member();
create trigger stamp_member before insert on invoices for each row execute function _stamp_member();
create trigger stamp_member before insert or update on daily_order_counts for each row execute function _stamp_member();

create function _initial_stock() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.quantity > 0 then
    insert into movements (product_id, type, quantity, reason, note)
    values (new.id, 'in', new.quantity, 'adjustment', 'Initial stock on product creation');
  end if;
  return null;
end $$;
create trigger initial_stock after insert on products for each row execute function _initial_stock();

-- The existing functions keep doing the work under an internal name; a
-- permission check now sits in front of each one.
alter function adjust_stock(uuid, numeric, text, text, text, text, uuid) rename to _core_adjust_stock;
alter function receive_purchase_order(uuid, jsonb, text, text) rename to _core_receive_purchase_order;
alter function confirm_direct_order(uuid, text, text) rename to _core_confirm_direct_order;
alter function set_shopify_order_workflow_status(uuid, text, text, text) rename to _core_set_workflow_status;
alter function set_shipment(uuid, uuid, text, text) rename to _core_set_shipment;
alter function mark_product_counted(uuid, text) rename to _core_mark_product_counted;
alter function set_product_pack_size(uuid, numeric, numeric, text) rename to _core_set_product_pack_size;

create function adjust_stock(p_product_id uuid, p_delta numeric, p_reason text, p_note text, p_member_name text, p_member_role text, p_po_id uuid default null)
returns products language plpgsql security definer set search_path = public as $$
begin
  perform _need('stock.change');
  if p_reason in ('adjustment','damaged') and abs(p_delta) > (select large_adjust_qty from app_settings) and not can('approvals.admin') then
    raise exception 'This change is large and needs approval. Update the app and try again.';
  end if;
  return _core_adjust_stock(p_product_id, p_delta, p_reason, p_note, '', '', p_po_id);
end $$;

create function receive_purchase_order(p_po_id uuid, p_received jsonb, p_member_name text, p_member_role text)
returns purchase_orders language plpgsql security definer set search_path = public as $$
begin
  perform _need('stock.change');
  return _core_receive_purchase_order(p_po_id, p_received, '', '');
end $$;

create function mark_product_counted(p_product_id uuid, p_note text default null)
returns products language plpgsql security definer set search_path = public as $$
begin perform _need('stock.change'); return _core_mark_product_counted(p_product_id, p_note); end $$;

create function set_product_pack_size(p_product_id uuid, p_pack_size_grams numeric, p_new_quantity numeric default null, p_note text default null)
returns products language plpgsql security definer set search_path = public as $$
begin perform _need('stock.change'); return _core_set_product_pack_size(p_product_id, p_pack_size_grams, p_new_quantity, p_note); end $$;

create function confirm_direct_order(p_invoice_id uuid, p_member_name text, p_member_role text)
returns invoices language plpgsql security definer set search_path = public as $$
declare v invoices; it record; v_ref text;
begin
  perform _need('invoices.confirm');
  select * into v from invoices where id = p_invoice_id for update;
  if not found then raise exception 'Order not found'; end if;
  if v.status <> 'draft' then raise exception 'This order has already been confirmed'; end if;
  v_ref := _next_ref(v.entity_id, 'invoice');
  for it in select * from invoice_items where invoice_id = p_invoice_id and product_id is not null loop
    perform _core_adjust_stock(it.product_id, -it.quantity, 'sold', 'Direct order ' || v_ref, '', '');
  end loop;
  update invoices set kind = 'gst', status = 'confirmed', invoice_number = nextval('gst_invoice_number_seq'),
    invoice_ref = v_ref, updated_at = now() where id = p_invoice_id returning * into v;
  return v;
end $$;

create function set_shipment(p_shopify_order_id uuid, p_invoice_id uuid, p_courier_name text, p_tracking_number text)
returns shipments language plpgsql security definer set search_path = public as $$
begin
  perform _need('orders.pack');
  return _core_set_shipment(p_shopify_order_id, p_invoice_id, p_courier_name, p_tracking_number);
end $$;

create function _order_block(p_order uuid, p_invoice uuid) returns text language plpgsql stable security definer set search_path = public as $$
begin
  if exists (select 1 from order_requests where kind = 'hold' and status = 'open'
    and (shopify_order_id = p_order or invoice_id = p_invoice)) then return 'This order is on hold.'; end if;
  if exists (select 1 from order_requests where kind = 'cancel' and status in ('open','approved')
    and (shopify_order_id = p_order or invoice_id = p_invoice)) then return 'This order is cancelled or waiting for a cancellation decision.'; end if;
  if p_order is not null and (select block_uncaptured from app_settings)
    and exists (select 1 from shopify_orders where id = p_order and financial_status = 'AUTHORIZED')
    and not exists (select 1 from order_requests where shopify_order_id = p_order and kind = 'payment_cleared') then
    return 'The payment for this order has not been captured or cleared yet.';
  end if;
  return null;
end $$;

create function set_shopify_order_workflow_status(p_order_id uuid, p_new_status text, p_expected_status text, p_override_reason text default null)
returns table (workflow_status text, workflow_updated_by uuid, workflow_updated_at timestamptz,
  workflow_hold_override_reason text, workflow_hold_override_by uuid, workflow_hold_override_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare v_block text; v_override boolean := can('approvals.admin') and btrim(coalesce(p_override_reason, '')) <> '';
begin
  perform _need('orders.pack');
  if p_new_status in ('packed','shipped') then
    v_block := _order_block(p_order_id, null);
    if v_block is not null and not v_override then raise exception '%', v_block; end if;
  end if;
  if p_new_status = 'shipped' and not v_override and not exists (select 1 from shipments where shopify_order_id = p_order_id) then
    raise exception 'Save the courier and tracking number before marking this order dispatched.';
  end if;
  -- once the pack screen exists (block 3), Packed goes through its scan check
  if p_new_status = 'packed' and not v_override and to_regclass('public.pack_checks') is not null
    and coalesce(current_setting('ops.pack_checked', true), '') <> p_order_id::text then
    raise exception 'Use the Pack screen to check the items, or give an admin reason.';
  end if;
  if v_override then perform _event(p_order_id, null, 'Override used', p_override_reason); end if;
  return query select * from _core_set_workflow_status(p_order_id, p_new_status, p_expected_status, p_override_reason);
end $$;

create function set_direct_status(p_invoice_id uuid, p_status text) returns invoices
language plpgsql security definer set search_path = public as $$
declare v invoices; v_block text;
begin
  perform _need('orders.pack');
  select * into v from invoices where id = p_invoice_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not ((v.status, p_status) in (('confirmed','shipped'), ('shipped','delivered'))) then
    raise exception 'This order cannot be moved from % to %', v.status, p_status;
  end if;
  if p_status = 'shipped' then
    v_block := _order_block(null, p_invoice_id);
    if v_block is not null then raise exception '%', v_block; end if;
    if not exists (select 1 from shipments where invoice_id = p_invoice_id) then
      raise exception 'Save the courier and tracking number before marking this order dispatched.';
    end if;
  end if;
  update invoices set status = p_status, updated_at = now() where id = p_invoice_id returning * into v;
  return v;
end $$;

create function set_invoice_paid(p_invoice_id uuid, p_paid boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _need('invoices.confirm');
  update invoices set payment_status = case when p_paid then 'paid' else 'pending' end, updated_at = now() where id = p_invoice_id;
end $$;

-- ---------- role rules on every table ----------
create or replace function is_team_member(p_uid uuid) returns boolean language sql security definer set search_path = public stable as $$
  select exists (select 1 from team_members where id = p_uid and active)
$$;

do $$ declare t text; begin
  foreach t in array '{customers,daily_order_counts,invoice_items,invoices,movements,products,purchase_orders,suppliers}'::text[] loop
    execute format('drop policy "team full access" on %I', t);
    execute format('revoke truncate, references, trigger on %I from authenticated', t);
  end loop;
end $$;
revoke insert, update, delete, truncate, references, trigger on team_members from authenticated;
revoke truncate, references, trigger on couriers from authenticated;
revoke insert, update, delete on movements from authenticated;
revoke update on invoices, invoice_items from authenticated;

alter table customers add column created_by uuid default auth.uid();
create policy "read" on customers for select to authenticated using ((select can('customers.all')) or (select can('customers.view')) and created_by = (select auth.uid()));
create policy "add" on customers for insert to authenticated with check ((select can('invoices.draft')));
create policy "edit" on customers for update to authenticated using ((select can('customers.all'))) with check ((select can('customers.all')));
create policy "read" on daily_order_counts for select to authenticated using ((select can('counts.edit')));
create policy "add" on daily_order_counts for insert to authenticated with check ((select can('counts.edit')));
create policy "edit" on daily_order_counts for update to authenticated using ((select can('counts.edit'))) with check ((select can('counts.edit')));
create policy "read" on invoices for select to authenticated using ((select can('invoices.draft')));
create policy "add drafts" on invoices for insert to authenticated with check ((select can('invoices.draft')) and status = 'draft'
  and kind = 'proforma' and invoice_number is null and invoice_ref is null and packed_at is null and payment_status = 'pending');
create policy "delete drafts" on invoices for delete to authenticated using ((select can('invoices.draft')) and status = 'draft');
create policy "read" on invoice_items for select to authenticated using ((select can('invoices.draft')));
create policy "add to drafts" on invoice_items for insert to authenticated with check ((select can('invoices.draft'))
  and exists (select 1 from invoices i where i.id = invoice_id and i.status = 'draft'));
create policy "delete from drafts" on invoice_items for delete to authenticated using ((select can('invoices.draft'))
  and exists (select 1 from invoices i where i.id = invoice_id and i.status = 'draft'));
create policy "read" on movements for select to authenticated using ((select can('stock.view')));
create policy "read" on products for select to authenticated using ((select can('stock.view')));
create policy "add" on products for insert to authenticated with check ((select can('products.edit')));
create policy "edit" on products for update to authenticated using ((select can('products.edit'))) with check ((select can('products.edit')));
create policy "delete" on products for delete to authenticated using ((select can('approvals.admin')));
create policy "read" on purchase_orders for select to authenticated using ((select can('purchasing.view')));
create policy "add" on purchase_orders for insert to authenticated with check ((select can('purchasing.edit')));
create policy "edit" on purchase_orders for update to authenticated using ((select can('purchasing.edit'))) with check ((select can('purchasing.edit')));
create policy "delete" on purchase_orders for delete to authenticated using ((select can('purchasing.edit')));
create policy "read" on suppliers for select to authenticated using ((select can('purchasing.view')));
create policy "add" on suppliers for insert to authenticated with check ((select can('purchasing.edit')));
create policy "edit" on suppliers for update to authenticated using ((select can('purchasing.edit'))) with check ((select can('purchasing.edit')));
create policy "delete" on suppliers for delete to authenticated using ((select can('purchasing.edit')));

alter policy "team members can read couriers" on couriers using ((select my_role()) is not null);
alter policy "team members can read shipments" on shipments using ((select my_role()) is not null);
alter policy "team members can read shopify_settings" on shopify_settings using ((select my_role()) is not null);
alter policy "ping readable" on shopify_sync_ping using ((select my_role()) is not null);
alter policy "visible to staff, all to admins" on team_notices
  using ((select my_role()) is not null and (hidden_at is null or (select can('approvals.admin'))));
alter policy "team members can read seen" on team_notice_seen using ((select my_role()) is not null);
alter policy "members mark their own seen" on team_notice_seen
  with check (team_member_id = (select auth.uid()) and (select my_role()) is not null);
alter policy "visible to staff, all to admins" on order_notes
  using ((select my_role()) is not null and (hidden_at is null or (select can('approvals.admin'))));
alter policy "members add notes" on order_notes with check (created_by = (select auth.uid()) and (select my_role()) is not null);

create function _enable(p_table text, p_read text) returns void language plpgsql set search_path = public as $$
begin
  execute format('alter table %I enable row level security', p_table);
  execute format('revoke all on %I from public, anon, authenticated', p_table);
  if p_read <> '' then
    execute format('grant select on %I to authenticated', p_table);
    execute format('create policy "read" on %I for select to authenticated using (%s)', p_table, p_read);
  end if;
end $$;
select _enable('price_costs', '(select can(''cost.view''))');
select _enable('po_costs', '(select can(''cost.view''))');
select _enable('legal_entities', '(select my_role()) is not null');
select _enable('invoice_series', '');
select _enable('order_events', '(select can(''orders.view''))');
select _enable('order_requests', '(select can(''orders.view''))');
grant insert, update on legal_entities to authenticated;
create policy "add" on legal_entities for insert to authenticated with check ((select can('settings.edit')));
create policy "edit" on legal_entities for update to authenticated using ((select can('settings.edit'))) with check ((select can('settings.edit')));

-- ---------- order views: money and email only for the roles allowed them ----------
create or replace view shopify_orders_view as
select so.id, so.shopify_order_id, so.order_number, so.shopify_created_at, so.shopify_updated_at, so.cancelled_at,
  so.fulfillment_status, so.customer_name, so.customer_phone,
  case when (select can('customers.all')) then so.customer_email end as customer_email,
  so.shipping_address,
  case when (select can('customers.all')) then so.billing_address end as billing_address,
  so.tags, so.note, so.workflow_status, so.workflow_updated_by, so.workflow_updated_at, so.synced_at,
  case when (select can('orders.value')) then so.financial_status end as financial_status,
  case when (select can('orders.value')) then so.currency end as currency,
  case when (select can('orders.value')) then so.subtotal_price end as subtotal_price,
  case when (select can('orders.value')) then so.total_tax end as total_tax,
  case when (select can('orders.value')) then so.total_price end as total_price,
  (so.cancelled_at is not null or so.financial_status in ('PENDING','VOIDED','REFUNDED')) as payment_hold,
  false as is_cod, -- kept for older app versions; OotyMade takes prepaid orders only
  so.workflow_hold_override_reason, so.workflow_hold_override_by, so.workflow_hold_override_at,
  so.phone_key,
  case so.financial_status when 'PAID' then 'Paid' when 'AUTHORIZED' then 'Not captured' when 'PENDING' then 'Payment pending'
    when 'REFUNDED' then 'Refunded' when 'PARTIALLY_REFUNDED' then 'Part refunded' when 'VOIDED' then 'Voided' else 'Unknown' end as payment_label,
  exists (select 1 from order_requests r where r.shopify_order_id = so.id and r.kind = 'hold' and r.status = 'open') as on_hold
from shopify_orders so where (select can('orders.view'));

create or replace view shopify_order_items_view as
select oi.id, oi.order_id, oi.shopify_line_item_id, oi.sku, oi.title, oi.variant_title, oi.quantity, oi.unfulfilled_quantity, oi.product_id,
  case when (select can('orders.value')) then oi.unit_price end as unit_price
from shopify_order_items oi where (select can('orders.view'));

-- Everything needed to pack and dispatch, both channels, never any money.
create view pack_orders_view as
select so.id, 'shopify'::text as channel, so.order_number as label, so.shopify_created_at as created_at,
  so.customer_name, so.customer_phone, so.shipping_address, so.note,
  case when so.workflow_status in ('new','packing') then case when so.fulfillment_status = 'FULFILLED' then 'shipped' else 'to_pack' end
    else so.workflow_status end as stage,
  so.workflow_status = 'packing' as started,
  (so.financial_status = 'AUTHORIZED') as uncaptured,
  (so.financial_status in ('PENDING','VOIDED','REFUNDED')) as payment_problem,
  exists (select 1 from order_requests r where r.shopify_order_id = so.id and (r.kind = 'hold' and r.status = 'open'
    or r.kind = 'cancel' and r.status in ('open','approved'))) as on_hold,
  s.courier_name, s.tracking_number, so.workflow_updated_at as stage_at
from shopify_orders so left join shipments s on s.shopify_order_id = so.id
where (select can('orders.pack')) and so.cancelled_at is null
union all
select i.id, 'direct', coalesce(i.invoice_ref, 'INV-' || i.invoice_number), i.created_at,
  i.customer_name_snapshot, i.customer_phone_snapshot,
  jsonb_build_object('name', i.customer_name_snapshot, 'address1', i.customer_address_snapshot, 'province', i.customer_state_snapshot, 'phone', i.customer_phone_snapshot),
  i.note, case when i.status = 'confirmed' then case when i.packed_at is null then 'to_pack' else 'packed' end else i.status end,
  false, i.payment_status = 'pending', false,
  exists (select 1 from order_requests r where r.invoice_id = i.id and (r.kind = 'hold' and r.status = 'open' or r.kind = 'cancel' and r.status in ('open','approved'))),
  s.courier_name, s.tracking_number, i.updated_at
from invoices i left join shipments s on s.invoice_id = i.id
where (select can('orders.pack')) and i.status in ('confirmed','shipped','delivered');

create view pack_items_view as
select oi.id, oi.order_id, oi.title || case when oi.variant_title <> '' then ' (' || oi.variant_title || ')' else '' end as title,
  oi.sku, p.sku as product_sku, oi.product_id, oi.quantity, p.location
from shopify_order_items oi left join products p on p.id = oi.product_id where (select can('orders.pack'))
union all
select ii.id, ii.invoice_id, ii.name_snapshot, coalesce(p.sku, ''), p.sku, ii.product_id, ii.quantity, p.location
from invoice_items ii left join products p on p.id = ii.product_id where (select can('orders.pack'));
revoke all on pack_orders_view, pack_items_view from public, anon, authenticated;
grant select on pack_orders_view, pack_items_view to authenticated;

select _lock_functions();
grant execute on function set_product_cost(uuid, numeric), norm_phone(text), set_direct_status(uuid, text), set_invoice_paid(uuid, boolean),
  adjust_stock(uuid, numeric, text, text, text, text, uuid), receive_purchase_order(uuid, jsonb, text, text), mark_product_counted(uuid, text),
  set_product_pack_size(uuid, numeric, numeric, text), confirm_direct_order(uuid, text, text), set_shipment(uuid, uuid, text, text),
  set_shopify_order_workflow_status(uuid, text, text, text) to authenticated;
alter publication supabase_realtime add table order_requests;
commit;
select 'OPS BLOCK 2 APPLIED' as status;
