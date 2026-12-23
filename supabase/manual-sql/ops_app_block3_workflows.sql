-- OPERATIONS APP, BLOCK 3 of 4 — customers and follow-up, approvals, packing,
-- manifests, returns, batches, counts, consignments, documents, reports.
-- Paste into its own SQL Editor tab and Run, after ops blocks 1 and 2.
--
-- Nothing here writes to Shopify, sends a message or deducts stock for
-- marketplace or Shopify sales. The daily follow-up check is OFF until an
-- owner or admin switches it on, and can be previewed first.
begin;

do $$ begin
  if to_regclass('public.price_costs') is null then raise exception 'STOP: run ops_app_block2_access.sql first.'; end if;
  if to_regclass('public.followup_tasks') is not null then raise exception 'STOP: block 3 has already been run. Nothing changed.'; end if;
end $$;

-- ---------- customers and follow-up ----------
create table customer_profiles (
  phone_key text primary key check (phone_key ~ '^\d{10}$'),
  name text not null default '', tags text[] not null default '{}', notes text not null default '',
  marketing_consent boolean not null default false,
  assigned_to uuid references team_members(id) on delete set null,
  updated_at timestamptz not null default now()
);
create table followup_tasks (
  id uuid primary key default gen_random_uuid(),
  phone_key text not null default '', customer_name text not null default '',
  shopify_order_id uuid references shopify_orders(id) on delete cascade,
  invoice_id uuid references invoices(id) on delete cascade,
  order_label text not null default '',
  rule text not null default 'manual' check (rule in ('manual','delivered','delay','uncaptured','return_received','refund_pending','reorder')),
  title text not null check (btrim(title) <> ''),
  due_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  assigned_to uuid references team_members(id) on delete set null,
  status text not null default 'open' check (status in ('open','done')),
  outcome text check (outcome in ('reached','no_answer','promised_reorder','complaint','not_interested')),
  note text not null default '', attempts integer not null default 0,
  created_by_name text not null default '', created_at timestamptz not null default now(),
  closed_by_name text, closed_at timestamptz,
  check (status = 'open' or outcome is not null)
);
create unique index followup_one_per_rule_shopify on followup_tasks (rule, shopify_order_id) where rule <> 'manual' and shopify_order_id is not null;
create unique index followup_one_per_rule_invoice on followup_tasks (rule, invoice_id) where rule <> 'manual' and invoice_id is not null;
create index followup_open_idx on followup_tasks (status, due_date);

create table message_templates (
  id uuid primary key default gen_random_uuid(), name text not null unique, body text not null,
  active boolean not null default true, updated_at timestamptz not null default now()
);
create table message_log (
  id bigint generated always as identity primary key, at timestamptz not null default now(),
  phone_key text not null, order_label text not null default '', template_name text not null default '',
  sent_by uuid, sent_by_name text not null default ''
);
insert into message_templates (name, body) values
  ('Order dispatched', 'Hi {name}, your OotyMade order {order} has been dispatched with {courier}. Tracking number: {awb}. {link}'),
  ('Delivery follow-up', 'Hi {name}, we hope your OotyMade order {order} reached you safely. Please tell us if anything was not right.'),
  ('Delivery delayed', 'Hi {name}, your OotyMade order {order} is taking longer than expected. We are checking with the courier and will update you.'),
  ('Payment check', 'Hi {name}, we are checking the payment for your OotyMade order {order}. Could you please confirm whether the amount was debited?'),
  ('Reorder reminder', 'Hi {name}, thank you for your last OotyMade order. Would you like us to help you place your next one?');

-- ---------- approvals ----------
create table approvals (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('stock_adjust','count','cancel_order','credit_note','return_inspection')),
  title text not null, reason text not null default '', payload jsonb not null default '{}',
  admin_only boolean not null default true,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid references team_members(id) on delete set null, requested_by_name text not null default '',
  created_at timestamptz not null default now(),
  decided_by_name text, decided_at timestamptz, decision_note text
);
create index approvals_status_idx on approvals (status, created_at desc);

-- ---------- stock batches ----------
create table stock_batches (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id) on delete cascade,
  batch_no text not null check (btrim(batch_no) <> ''), made_on date, best_before date,
  quantity numeric not null check (quantity >= 0), source text not null default '',
  created_by_name text not null default '', created_at timestamptz not null default now()
);
create index stock_batches_product_idx on stock_batches (product_id, best_before);

-- Stock going out uses up the batch that expires first.
create function _consume_batches() returns trigger language plpgsql security definer set search_path = public as $$
declare v_left numeric := -new.quantity; b record;
begin
  for b in select id, quantity from stock_batches where product_id = new.product_id and quantity > 0
    order by best_before nulls last, created_at for update loop
    exit when v_left <= 0;
    update stock_batches set quantity = greatest(0, quantity - v_left) where id = b.id;
    v_left := v_left - b.quantity;
  end loop;
  return null;
end $$;
create trigger consume_batches after insert on movements for each row when (new.quantity < 0) execute function _consume_batches();

create function _add_batch(p_product uuid, p_qty numeric, p_batch text, p_made date, p_best date, p_source text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_made is not null and p_best is not null and p_best < p_made then raise exception 'Best before date is earlier than the made date'; end if;
  if btrim(coalesce(p_batch, '')) = '' and p_best is null then return; end if;
  insert into stock_batches (product_id, batch_no, made_on, best_before, quantity, source, created_by_name)
  values (p_product, coalesce(nullif(btrim(p_batch), ''), 'No number'), p_made, p_best, p_qty, p_source, _my_name());
end $$;

create function add_production(p_product_id uuid, p_quantity numeric, p_batch_no text, p_made_on date, p_best_before date, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _need('stock.change');
  if coalesce(p_quantity, 0) <= 0 then raise exception 'Enter a quantity greater than zero'; end if;
  if btrim(coalesce(p_batch_no, '')) = '' then raise exception 'Enter the batch number'; end if;
  perform _core_adjust_stock(p_product_id, p_quantity, 'production', p_note, '', '');
  perform _add_batch(p_product_id, p_quantity, p_batch_no, p_made_on, p_best_before, 'production');
end $$;

-- p_lines: [{productId, qty, batchNo, madeOn, bestBefore}]
create function receive_po_with_batches(p_po_id uuid, p_lines jsonb, p_note text default '') returns purchase_orders
language plpgsql security definer set search_path = public as $$
declare v purchase_orders; l jsonb; v_left numeric;
begin
  perform _need('stock.change');
  select * into v from purchase_orders where id = p_po_id for update;
  if v.status not in ('ordered','partially_received') then raise exception 'Only an ordered purchase order can be received'; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    select (i->>'qtyOrdered')::numeric - (i->>'qtyReceived')::numeric into v_left
      from jsonb_array_elements(v.items) i where i->>'productId' = l->>'productId' limit 1;
    if v_left is null or (l->>'qty')::numeric < 0 or (l->>'qty')::numeric > v_left then
      raise exception 'A received quantity is more than what is left on this order';
    end if;
  end loop;
  v := _core_receive_purchase_order(p_po_id, p_lines, '', '');
  for l in select * from jsonb_array_elements(p_lines) loop
    if (l->>'qty')::numeric > 0 then
      perform _add_batch((l->>'productId')::uuid, (l->>'qty')::numeric, l->>'batchNo', nullif(l->>'madeOn', '')::date, nullif(l->>'bestBefore', '')::date, 'purchase order');
    end if;
  end loop;
  if btrim(coalesce(p_note, '')) <> '' then
    update purchase_orders set note = concat_ws(E'\n', nullif(note, ''), 'Receiving note (' || _my_name() || '): ' || p_note) where id = p_po_id returning * into v;
  end if;
  return v;
end $$;

-- Applied straight away, or sent for approval when large or requested by a manager.
create function request_adjustment(p_product_id uuid, p_delta numeric, p_reason text, p_note text) returns text
language plpgsql security definer set search_path = public as $$
declare v products;
begin
  perform _need('stock.request');
  if coalesce(p_delta, 0) = 0 then raise exception 'Enter a quantity'; end if;
  if p_reason not in ('received','adjustment','sold','damaged') then raise exception 'Choose a reason'; end if;
  if p_reason in ('adjustment','damaged') and btrim(coalesce(p_note, '')) = '' then raise exception 'Write a short note saying why'; end if;
  select * into v from products where id = p_product_id;
  if not found then raise exception 'Product not found'; end if;
  if p_delta < 0 and v.quantity + p_delta < 0 then raise exception 'Only % % in stock', v.quantity, v.unit; end if;
  if can('approvals.admin') or (can('stock.change') and not (p_reason in ('adjustment','damaged') and abs(p_delta) > (select large_adjust_qty from app_settings))) then
    perform _core_adjust_stock(p_product_id, p_delta, p_reason, p_note, '', '');
    return 'applied';
  end if;
  insert into approvals (kind, title, reason, payload, requested_by, requested_by_name)
  values ('stock_adjust', v.name || ': ' || case when p_delta > 0 then '+' else '' end || p_delta || ' ' || v.unit, p_note,
    jsonb_build_object('productId', p_product_id, 'delta', p_delta, 'reason', p_reason), auth.uid(), _my_name());
  perform _notify('approvals.admin', 'Stock change needs approval', v.name, '/approvals');
  return 'pending';
end $$;

-- ---------- packing, manifests ----------
create table pack_checks (
  id bigint generated always as identity primary key, at timestamptz not null default now(),
  shopify_order_id uuid references shopify_orders(id) on delete cascade, invoice_id uuid references invoices(id) on delete cascade,
  lines jsonb not null, mismatches integer not null default 0, override_reason text, packed_by_name text not null default ''
);
create table manifests (
  id uuid primary key default gen_random_uuid(), courier_name text not null,
  manifest_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  status text not null default 'open' check (status in ('open','closed')),
  created_by_name text not null default '', created_at timestamptz not null default now(), closed_by_name text, closed_at timestamptz
);
create table manifest_items (
  id uuid primary key default gen_random_uuid(), manifest_id uuid not null references manifests(id) on delete cascade,
  channel text not null, order_id uuid not null, label text not null, tracking_number text not null,
  scanned_at timestamptz, scanned_by_name text, unique (manifest_id, order_id)
);
create index manifest_items_order_idx on manifest_items (order_id);

-- p_lines: [{id, qty, manual}] — what was scanned (or ticked by hand when the item has no code)
create function complete_pack(p_channel text, p_order_id uuid, p_lines jsonb, p_mismatches integer, p_override text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_bad int; v_status text; v_block text; v_reason text := nullif(btrim(coalesce(p_override, '')), '');
begin
  perform _need('orders.pack');
  if v_reason is not null and not can('approvals.admin') then raise exception 'Only an owner or admin can override a mismatch'; end if;
  select count(*) into v_bad from pack_items_view i
    left join (select (l->>'id')::uuid as id, sum((l->>'qty')::numeric) as qty from jsonb_array_elements(p_lines) l group by 1) s on s.id = i.id
    where i.order_id = p_order_id and coalesce(s.qty, 0) <> i.quantity;
  if v_bad > 0 and v_reason is null then raise exception 'The scanned items do not match this order. Check the % line(s) marked in red.', v_bad; end if;
  if p_channel = 'shopify' then
    select workflow_status into v_status from shopify_orders where id = p_order_id for update;
    if v_status is null or v_status not in ('new','packing') then raise exception 'This order is not waiting to be packed'; end if;
    if v_status = 'new' then perform set_shopify_order_workflow_status(p_order_id, 'packing', 'new', v_reason); end if;
    perform set_config('ops.pack_checked', p_order_id::text, true);
    perform set_shopify_order_workflow_status(p_order_id, 'packed', 'packing', v_reason);
    perform set_config('ops.pack_checked', '', true);
  else
    v_block := _order_block(null, p_order_id);
    if v_block is not null and v_reason is null then raise exception '%', v_block; end if;
    update invoices set packed_at = now(), updated_at = now() where id = p_order_id and status = 'confirmed' and packed_at is null;
    if not found then raise exception 'This order is not waiting to be packed'; end if;
    perform _event(null, p_order_id, 'Packed', '');
  end if;
  insert into pack_checks (shopify_order_id, invoice_id, lines, mismatches, override_reason, packed_by_name)
  values (case when p_channel = 'shopify' then p_order_id end, case when p_channel <> 'shopify' then p_order_id end,
    p_lines, greatest(coalesce(p_mismatches, 0), v_bad), v_reason, _my_name());
  if v_reason is not null then
    perform _audit('pack.override', case when p_channel = 'shopify' then 'shopify_orders' else 'invoices' end, p_order_id::text, jsonb_build_object('reason', v_reason));
  end if;
end $$;

create function create_manifest(p_courier text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform _need('orders.pack');
  if not exists (select 1 from pack_orders_view where stage = 'packed' and courier_name = p_courier and not on_hold
    and id not in (select mi.order_id from manifest_items mi join manifests m on m.id = mi.manifest_id where m.status = 'open')) then
    raise exception 'No packed parcels with a tracking number are waiting for %', p_courier;
  end if;
  insert into manifests (courier_name, created_by_name) values (p_courier, _my_name()) returning id into v_id;
  insert into manifest_items (manifest_id, channel, order_id, label, tracking_number)
    select v_id, channel, id, label, tracking_number from pack_orders_view where stage = 'packed' and courier_name = p_courier and not on_hold
    and id not in (select mi.order_id from manifest_items mi join manifests m on m.id = mi.manifest_id where m.status = 'open');
  return v_id;
end $$;

create function scan_manifest(p_manifest_id uuid, p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare v manifest_items; v_code text := upper(btrim(coalesce(p_code, '')));
begin
  perform _need('orders.pack');
  if not exists (select 1 from manifests where id = p_manifest_id and status = 'open') then raise exception 'This manifest is closed'; end if;
  select * into v from manifest_items where manifest_id = p_manifest_id and v_code <> ''
    and (upper(tracking_number) = v_code or upper(label) = v_code or upper(ltrim(label, '#')) = v_code) limit 1;
  if not found then raise exception 'This parcel is not on the manifest: %', p_code; end if;
  if v.scanned_at is null then
    update manifest_items set scanned_at = now(), scanned_by_name = _my_name() where id = v.id;
  end if;
  return v.label;
end $$;

-- Marks the scanned parcels dispatched; parcels not scanned stay packed.
create function close_manifest(p_manifest_id uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare i record; v_n int := 0;
begin
  perform _need('orders.pack');
  perform 1 from manifests where id = p_manifest_id and status = 'open' for update;
  if not found then raise exception 'This manifest is already closed'; end if;
  for i in select * from manifest_items where manifest_id = p_manifest_id and scanned_at is not null loop
    if i.channel = 'shopify' then
      if (select workflow_status from shopify_orders where id = i.order_id) = 'packed' then
        perform set_shopify_order_workflow_status(i.order_id, 'shipped', 'packed');
      end if;
    elsif (select status from invoices where id = i.order_id) = 'confirmed' then
      perform set_direct_status(i.order_id, 'shipped');
    end if;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'Scan at least one parcel before closing'; end if;
  update manifests set status = 'closed', closed_at = now(), closed_by_name = _my_name() where id = p_manifest_id;
  perform _audit('manifest.closed', 'manifests', p_manifest_id::text, jsonb_build_object('scanned', v_n,
    'missing', (select count(*) from manifest_items where manifest_id = p_manifest_id and scanned_at is null)));
  return v_n;
end $$;

-- ---------- returns ----------
create table returns (
  id uuid primary key default gen_random_uuid(),
  shopify_order_id uuid references shopify_orders(id) on delete set null, invoice_id uuid references invoices(id) on delete set null,
  order_label text not null check (btrim(order_label) <> ''), channel text not null, courier_name text not null default '',
  customer_name text not null default '', phone_key text not null default '',
  kind text not null default 'return' check (kind in ('return','rto')),
  reason text not null check (btrim(reason) <> ''), note text not null default '',
  status text not null default 'reported' check (status in ('reported','received','inspected','closed')),
  credit_status text not null default 'none' check (credit_status in ('none','requested','approved','rejected')),
  credit_amount numeric, credit_ref text,
  created_by_name text not null default '', created_at timestamptz not null default now(), received_at timestamptz, inspected_at timestamptz
);
create index returns_shopify_idx on returns (shopify_order_id);
create table return_items (
  id uuid primary key default gen_random_uuid(), return_id uuid not null references returns(id) on delete cascade,
  product_id uuid references products(id) on delete set null, name text not null, quantity numeric not null check (quantity > 0),
  outcome text check (outcome in ('restock','damaged','dispose')), note text not null default '', photo text not null default '',
  batch_no text not null default '', best_before date, approved boolean not null default false
);
create index return_items_return_idx on return_items (return_id);
create table credit_notes (
  id uuid primary key default gen_random_uuid(), ref text not null unique, invoice_id uuid not null references invoices(id),
  return_id uuid references returns(id) on delete set null, entity_id uuid not null references legal_entities(id),
  amount numeric not null check (amount > 0), created_at timestamptz not null default now(), approved_by_name text not null default ''
);

create function open_return(p_shopify_order_id uuid, p_invoice_id uuid, p_label text, p_channel text, p_kind text, p_reason text, p_note text, p_courier text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; o record;
begin
  perform _need('returns.handle');
  if p_shopify_order_id is not null then
    select order_number as label, customer_name as name, phone_key as phone, 'Shopify' as channel into o from shopify_orders where id = p_shopify_order_id;
  elsif p_invoice_id is not null then
    select coalesce(invoice_ref, 'INV-' || invoice_number) as label, customer_name_snapshot as name, phone_key as phone, 'Direct' as channel into o from invoices where id = p_invoice_id and status <> 'draft';
  else select p_label as label, '' as name, '' as phone, coalesce(nullif(p_channel, ''), 'Other') as channel into o; end if;
  if o.label is null then raise exception 'Order not found'; end if;
  insert into returns (shopify_order_id, invoice_id, order_label, channel, customer_name, phone_key, kind, reason, note, courier_name, created_by_name)
  values (p_shopify_order_id, p_invoice_id, o.label, o.channel, coalesce(o.name, ''), coalesce(o.phone, ''), p_kind, p_reason, coalesce(p_note, ''),
    coalesce((select courier_name from shipments where shopify_order_id = p_shopify_order_id or invoice_id = p_invoice_id limit 1), nullif(p_courier, ''), ''), _my_name())
  returning id into v_id;
  if p_shopify_order_id is not null or p_invoice_id is not null then perform _event(p_shopify_order_id, p_invoice_id, 'Return opened', p_reason); end if;
  return v_id;
end $$;

create function receive_return(p_return_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v returns;
begin
  perform _need('returns.handle');
  update returns set status = 'received', received_at = now() where id = p_return_id and status = 'reported' returning * into v;
  if not found then raise exception 'This return has already been received'; end if;
  if v.shopify_order_id is not null or v.invoice_id is not null then perform _event(v.shopify_order_id, v.invoice_id, 'Return received', ''); end if;
end $$;

create function _apply_inspection(p_return_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i record; v returns;
begin
  select * into v from returns where id = p_return_id;
  for i in select * from return_items where return_id = p_return_id and not approved loop
    if i.outcome = 'restock' and i.product_id is not null then
      perform _core_adjust_stock(i.product_id, i.quantity, 'returned', 'Return ' || v.order_label, '', '');
      perform _add_batch(i.product_id, i.quantity, i.batch_no, null, i.best_before, 'return');
    end if;
    update return_items set approved = true where id = i.id;
  end loop;
  update returns set status = 'inspected', inspected_at = coalesce(inspected_at, now()) where id = p_return_id;
end $$;

-- p_items: [{productId, name, qty, outcome, note, photo, batchNo, bestBefore}]. Stock moves only on approval.
create function inspect_return(p_return_id uuid, p_items jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare i jsonb; v returns;
begin
  perform _need('returns.handle');
  select * into v from returns where id = p_return_id for update;
  if v.status is distinct from 'received' then raise exception 'Receive the parcel before inspecting it'; end if;
  if exists (select 1 from return_items where return_id = p_return_id) then raise exception 'This inspection is already waiting for approval'; end if;
  if jsonb_array_length(p_items) = 0 then raise exception 'Add at least one item'; end if;
  for i in select * from jsonb_array_elements(p_items) loop
    if i->>'outcome' is null or i->>'outcome' not in ('restock','damaged','dispose') then raise exception 'Choose an outcome for every item'; end if;
    if i->>'outcome' <> 'restock' and (btrim(coalesce(i->>'note', '')) = '' or coalesce(i->>'photo', '') = '') then
      raise exception 'Damaged and disposed items need a photo and a note'; end if;
    if i->>'outcome' = 'restock' and nullif(i->>'productId', '') is null then raise exception 'Choose the stock product for every item you restock'; end if;
    if length(coalesce(i->>'photo', '')) > 400000 then raise exception 'The photo is too large'; end if;
    insert into return_items (return_id, product_id, name, quantity, outcome, note, photo, batch_no, best_before)
    values (p_return_id, nullif(i->>'productId', '')::uuid, i->>'name', (i->>'qty')::numeric, i->>'outcome', coalesce(i->>'note', ''),
      coalesce(i->>'photo', ''), coalesce(i->>'batchNo', ''), nullif(i->>'bestBefore', '')::date);
  end loop;
  if v.shopify_order_id is not null or v.invoice_id is not null then perform _event(v.shopify_order_id, v.invoice_id, 'Return inspected', ''); end if;
  if can('approvals.decide') then perform _apply_inspection(p_return_id); return 'applied'; end if;
  insert into approvals (kind, title, reason, payload, admin_only, requested_by, requested_by_name)
  values ('return_inspection', 'Return ' || v.order_label, v.reason, jsonb_build_object('returnId', p_return_id), false, auth.uid(), _my_name());
  perform _notify('approvals.decide', 'Return inspection needs approval', v.order_label, '/approvals');
  return 'pending';
end $$;

create function request_credit(p_return_id uuid, p_amount numeric, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v returns;
begin
  perform _need('returns.handle');
  select * into v from returns where id = p_return_id for update;
  if not found then raise exception 'Return not found'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount'; end if;
  if v.credit_status in ('requested','approved') then raise exception 'A credit note has already been requested'; end if;
  if v.invoice_id is not null and p_amount > (select total from invoices where id = v.invoice_id)
    - coalesce((select sum(amount) from credit_notes where invoice_id = v.invoice_id), 0) then
    raise exception 'The amount is more than what is left on the invoice'; end if;
  update returns set credit_status = 'requested', credit_amount = p_amount where id = p_return_id;
  insert into approvals (kind, title, reason, payload, admin_only, requested_by, requested_by_name)
  values ('credit_note', 'Credit note for ' || v.order_label, coalesce(p_reason, ''), jsonb_build_object('returnId', p_return_id, 'amount', p_amount), false, auth.uid(), _my_name());
  perform _notify('approvals.decide', 'Credit note needs approval', v.order_label, '/approvals');
end $$;

create function close_return(p_return_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _need('approvals.decide');
  update returns set status = 'closed' where id = p_return_id and status = 'inspected' and credit_status <> 'requested';
  if not found then raise exception 'Finish the inspection and the credit note decision first'; end if;
end $$;

-- ---------- holds, cancellations, address changes, cleared payments ----------
create function request_on_order(p_shopify_order_id uuid, p_invoice_id uuid, p_kind text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_label text; v_id uuid;
begin
  perform _need('orders.manage');
  if (p_shopify_order_id is null) = (p_invoice_id is null) then raise exception 'Choose one order'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Enter a reason'; end if;
  if exists (select 1 from order_requests where kind = p_kind and status = 'open' and (shopify_order_id = p_shopify_order_id or invoice_id = p_invoice_id)) then
    raise exception 'There is already an open request like this on the order'; end if;
  insert into order_requests (shopify_order_id, invoice_id, kind, reason, created_by, created_by_name, status)
  values (p_shopify_order_id, p_invoice_id, p_kind, p_reason, auth.uid(), _my_name(), case when p_kind = 'payment_cleared' then 'approved' else 'open' end) returning id into v_id;
  perform _event(p_shopify_order_id, p_invoice_id, case p_kind when 'hold' then 'On hold' when 'cancel' then 'Cancellation requested'
    when 'address_change' then 'Address change requested' else 'Payment marked cleared' end, p_reason);
  if p_kind = 'cancel' then
    v_label := coalesce((select order_number from shopify_orders where id = p_shopify_order_id), (select coalesce(invoice_ref, customer_name_snapshot) from invoices where id = p_invoice_id));
    insert into approvals (kind, title, reason, payload, requested_by, requested_by_name)
    values ('cancel_order', 'Cancel ' || v_label, p_reason, jsonb_build_object('requestId', v_id), auth.uid(), _my_name());
    perform _notify('approvals.admin', 'Cancellation needs approval', v_label, '/approvals');
  end if;
end $$;

create function close_order_request(p_request_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v order_requests;
begin
  perform _need('orders.manage');
  update order_requests set status = 'closed', closed_at = now() where id = p_request_id and status = 'open' and kind in ('hold','address_change') returning * into v;
  if not found then raise exception 'This request is already closed'; end if;
  perform _event(v.shopify_order_id, v.invoice_id, case v.kind when 'hold' then 'Hold removed' else 'Address change done' end, '');
end $$;

-- ---------- counts ----------
create table count_sessions (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'open' check (status in ('open','pending','applied','rejected')),
  created_by_name text not null default '', created_at timestamptz not null default now(), closed_at timestamptz
);
create table count_lines (
  id uuid primary key default gen_random_uuid(), session_id uuid not null references count_sessions(id) on delete cascade,
  product_id uuid not null references products(id) on delete cascade, expected numeric, counted numeric check (counted >= 0),
  unique (session_id, product_id)
);

create function start_count(p_product_ids uuid[] default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform _need('stock.request');
  if exists (select 1 from count_sessions where status = 'open') then raise exception 'Finish the open count first'; end if;
  insert into count_sessions (created_by_name) values (_my_name()) returning id into v_id;
  if coalesce(array_length(p_product_ids, 1), 0) > 0 then
    insert into count_lines (session_id, product_id) select distinct v_id, unnest(p_product_ids);
  else -- today's few: never counted or counted longest ago
    insert into count_lines (session_id, product_id) select v_id, id from products order by last_counted_at nulls first, quantity desc limit 8;
  end if;
  return v_id;
end $$;

create function _apply_count(p_session uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l record;
begin
  for l in select * from count_lines where session_id = p_session loop
    -- only the difference found at counting time is applied, so stock moved since then is kept
    if l.counted <> l.expected then
      perform _core_adjust_stock(l.product_id, l.counted - l.expected, 'adjustment', 'Cycle count', '', '');
    end if;
    update products set last_counted_at = now(), has_been_counted = true where id = l.product_id;
  end loop;
  update count_sessions set status = 'applied', closed_at = now() where id = p_session;
end $$;

-- p_lines: [{productId, counted}]
create function submit_count(p_session_id uuid, p_lines jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare v_max numeric;
begin
  perform _need('stock.request');
  perform 1 from count_sessions where id = p_session_id and status = 'open' for update;
  if not found then raise exception 'This count is already finished'; end if;
  update count_lines c set counted = (l->>'counted')::numeric, expected = p.quantity
    from jsonb_array_elements(p_lines) l, products p
    where c.session_id = p_session_id and c.product_id = (l->>'productId')::uuid and p.id = c.product_id;
  if exists (select 1 from count_lines where session_id = p_session_id and counted is null) then raise exception 'Enter a count for every product'; end if;
  select max(abs(counted - expected)) into v_max from count_lines where session_id = p_session_id;
  if can('approvals.admin') or (can('stock.change') and v_max <= (select count_variance_limit from app_settings)) then
    perform _apply_count(p_session_id); return 'applied';
  end if;
  update count_sessions set status = 'pending' where id = p_session_id;
  insert into approvals (kind, title, reason, payload, requested_by, requested_by_name)
  values ('count', 'Stock count with a variance of up to ' || v_max, '', jsonb_build_object('sessionId', p_session_id), auth.uid(), _my_name());
  perform _notify('approvals.admin', 'Stock count needs approval', '', '/approvals');
  return 'pending';
end $$;

-- ---------- one place that decides approvals ----------
create function decide_approval(p_id uuid, p_approve boolean, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare a approvals; r order_requests; v returns; v_ref text;
begin
  perform _need('approvals.decide');
  select * into a from approvals where id = p_id for update;
  if not found or a.status <> 'pending' then raise exception 'This has already been decided'; end if;
  if not can('approvals.admin') then
    if a.admin_only then raise exception 'Only an owner or admin can decide this'; end if;
    if a.requested_by = auth.uid() then raise exception 'Someone else must approve your own request'; end if;
  end if;
  update approvals set status = case when p_approve then 'approved' else 'rejected' end, decided_by_name = _my_name(), decided_at = now(), decision_note = p_note where id = p_id;

  if a.kind = 'stock_adjust' and p_approve then
    if (select quantity from products where id = (a.payload->>'productId')::uuid) + (a.payload->>'delta')::numeric < 0 then
      raise exception 'There is no longer enough stock for this change'; end if;
    perform _core_adjust_stock((a.payload->>'productId')::uuid, (a.payload->>'delta')::numeric, a.payload->>'reason',
      a.reason || ' (requested by ' || a.requested_by_name || ')', '', '');
  elsif a.kind = 'count' then
    if p_approve then perform _apply_count((a.payload->>'sessionId')::uuid);
    else update count_sessions set status = 'rejected', closed_at = now() where id = (a.payload->>'sessionId')::uuid; end if;
  elsif a.kind = 'return_inspection' then
    if p_approve then perform _apply_inspection((a.payload->>'returnId')::uuid);
    else delete from return_items where return_id = (a.payload->>'returnId')::uuid and not approved; end if;
  elsif a.kind = 'cancel_order' then
    update order_requests set status = case when p_approve then 'approved' else 'rejected' end, closed_at = now()
      where id = (a.payload->>'requestId')::uuid returning * into r;
    perform _event(r.shopify_order_id, r.invoice_id, case when p_approve then 'Cancellation approved' else 'Cancellation rejected' end, coalesce(p_note, ''));
    if p_approve and r.invoice_id is not null then
      if (select status from invoices where id = r.invoice_id) not in ('draft','confirmed') then raise exception 'A dispatched order cannot be cancelled. Open a return instead.'; end if;
      if (select status from invoices where id = r.invoice_id) = 'confirmed' then
        perform _core_adjust_stock(product_id, quantity, 'returned', 'Order cancelled', '', '') from invoice_items where invoice_id = r.invoice_id and product_id is not null;
      end if;
      update invoices set status = 'cancelled', updated_at = now() where id = r.invoice_id;
    end if;
  elsif a.kind = 'credit_note' then
    select * into v from returns where id = (a.payload->>'returnId')::uuid for update;
    if p_approve and v.invoice_id is not null then
      if v.credit_amount > (select total from invoices where id = v.invoice_id)
        - coalesce((select sum(amount) from credit_notes where invoice_id = v.invoice_id), 0) then raise exception 'The amount is more than what is left on the invoice'; end if;
      v_ref := _next_ref((select entity_id from invoices where id = v.invoice_id), 'credit');
      insert into credit_notes (ref, invoice_id, return_id, entity_id, amount, approved_by_name)
      values (v_ref, v.invoice_id, v.id, (select entity_id from invoices where id = v.invoice_id), v.credit_amount, _my_name());
    end if;
    update returns set credit_status = case when p_approve then 'approved' else 'rejected' end, credit_ref = v_ref where id = v.id;
  end if;

  perform _audit('approval.' || case when p_approve then 'approved' else 'rejected' end, 'approvals', p_id::text, jsonb_build_object('kind', a.kind, 'title', a.title, 'note', p_note));
  if a.requested_by is distinct from auth.uid() and a.requested_by is not null then
    insert into notifications (member_id, title, body, link)
    values (a.requested_by, a.title || case when p_approve then ': approved' else ': rejected' end, coalesce(p_note, ''), '');
  end if;
end $$;

-- ---------- consignments, documents ----------
create table consignments (
  id uuid primary key default gen_random_uuid(), channel text not null, reference text not null default '',
  status text not null default 'planned' check (status in ('planned','ready','sent','received','cancelled')),
  dispatch_date date, checklist jsonb not null default '{}', note text not null default '',
  created_by_name text not null default '', created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table consignment_lines (
  id uuid primary key default gen_random_uuid(), consignment_id uuid not null references consignments(id) on delete cascade,
  product_id uuid not null references products(id) on delete cascade, quantity numeric not null check (quantity > 0), unique (consignment_id, product_id)
);
create table documents (
  id uuid primary key default gen_random_uuid(), name text not null check (btrim(name) <> ''), number text not null default '',
  entity_id uuid references legal_entities(id), expires_on date, note text not null default '', updated_at timestamptz not null default now()
);

create function save_consignment(p_id uuid, p_channel text, p_reference text, p_dispatch_date date, p_note text, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_id;
begin
  perform _need('purchasing.edit');
  if jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one product'; end if;
  if v_id is null then
    insert into consignments (channel, reference, dispatch_date, note, created_by_name) values (p_channel, p_reference, p_dispatch_date, coalesce(p_note, ''), _my_name()) returning id into v_id;
  else
    update consignments set channel = p_channel, reference = p_reference, dispatch_date = p_dispatch_date, note = coalesce(p_note, ''), updated_at = now()
      where id = v_id and status in ('planned','ready');
    if not found then raise exception 'This consignment can no longer be edited'; end if;
    delete from consignment_lines where consignment_id = v_id;
  end if;
  insert into consignment_lines (consignment_id, product_id, quantity) select v_id, (l->>'productId')::uuid, sum((l->>'qty')::numeric) from jsonb_array_elements(p_lines) l group by 2;
  perform _audit('consignment.saved', 'consignments', v_id::text, jsonb_build_object('channel', p_channel, 'reference', p_reference));
  return v_id;
end $$;

create function set_consignment_check(p_id uuid, p_item text, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _need('orders.pack');
  update consignments set checklist = checklist || jsonb_build_object(p_item, p_done), updated_at = now() where id = p_id and status in ('planned','ready');
end $$;

create function set_consignment_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare v consignments; l record;
begin
  perform _need('purchasing.edit');
  select * into v from consignments where id = p_id for update;
  if not ((v.status, p_status) in (('planned','ready'), ('ready','planned'), ('ready','sent'), ('sent','received'), ('planned','cancelled'), ('ready','cancelled'))) then
    raise exception 'A consignment cannot go from % to %', v.status, p_status; end if;
  if p_status = 'sent' then
    for l in select c.product_id, c.quantity, p.quantity as stock, p.name from consignment_lines c join products p on p.id = c.product_id where consignment_id = p_id loop
      if l.stock < l.quantity then raise exception 'Not enough stock of %: % needed, % in stock', l.name, l.quantity, l.stock; end if;
      perform _core_adjust_stock(l.product_id, -l.quantity, 'consignment', v.channel || ' ' || v.reference, '', '');
    end loop;
  end if;
  update consignments set status = p_status, updated_at = now() where id = p_id;
  perform _audit('consignment.' || p_status, 'consignments', p_id::text, '{}');
end $$;

-- ---------- customers: functions ----------
create function _can_see_customer(p_phone text) returns boolean language sql stable security definer set search_path = public as $$
  select can('customers.all') or (can('customers.view') and (
    exists (select 1 from customer_profiles where phone_key = p_phone and assigned_to = auth.uid())
    or exists (select 1 from followup_tasks where phone_key = p_phone and assigned_to = auth.uid())))
$$;
create function can_see_customer(p_phone text) returns boolean language sql stable security definer set search_path = public as $$ select _can_see_customer(p_phone) $$;

create function list_customers(p_search text default '') returns table (phone_key text, name text, orders bigint, last_order timestamptz, lifetime_value numeric, tags text[], assigned_to uuid)
language plpgsql stable security definer set search_path = public as $$
declare v_all boolean := can('customers.all'); q text := lower(btrim(coalesce(p_search, '')));
begin
  perform _need('customers.view');
  return query
  with o as (
    select s.phone_key k, s.customer_name n, s.shopify_created_at at_, case when s.financial_status in ('PAID','AUTHORIZED','PARTIALLY_REFUNDED') then s.total_price else 0 end v
      from shopify_orders s where s.phone_key <> '' and s.cancelled_at is null
    union all select i.phone_key, i.customer_name_snapshot, i.created_at, i.total from invoices i where i.phone_key <> '' and i.status not in ('draft','cancelled')
    union all select p.phone_key, p.name, null, null from customer_profiles p
  ), g as (select k, (array_agg(n order by at_ desc nulls last) filter (where n <> ''))[1] n, count(at_) c, max(at_) l, coalesce(sum(v), 0) v from o group by k)
  select g.k, coalesce(nullif(p.name, ''), g.n, ''), g.c, g.l, case when v_all then g.v end, coalesce(p.tags, '{}'), p.assigned_to
  from g left join customer_profiles p on p.phone_key = g.k
  where (v_all or _can_see_customer(g.k)) and (q = '' or lower(coalesce(nullif(p.name, ''), g.n, '')) like '%' || q || '%' or g.k like '%' || q || '%' or q = any (p.tags))
  order by g.l desc nulls last limit 500;
end $$;

create function save_customer_profile(p_phone text, p_name text, p_tags text[], p_notes text, p_consent boolean, p_assigned_to uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not _can_see_customer(p_phone) then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  insert into customer_profiles (phone_key, name, tags, notes, marketing_consent, assigned_to)
  values (p_phone, coalesce(p_name, ''), coalesce(p_tags, '{}'), coalesce(p_notes, ''), coalesce(p_consent, false), case when can('customers.all') then p_assigned_to else auth.uid() end)
  on conflict (phone_key) do update set name = excluded.name, tags = excluded.tags, notes = excluded.notes, marketing_consent = excluded.marketing_consent,
    assigned_to = case when can('customers.all') then p_assigned_to else customer_profiles.assigned_to end, updated_at = now();
  perform _audit('customer.updated', 'customer_profiles', p_phone);
end $$;

create function save_followup(p_id uuid, p_title text, p_due date, p_assigned_to uuid, p_phone text, p_name text, p_shopify_order_id uuid default null, p_invoice_id uuid default null, p_label text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _need('customers.view');
  if not can('customers.all') then p_assigned_to := auth.uid(); end if;
  if p_id is null then
    insert into followup_tasks (title, due_date, assigned_to, phone_key, customer_name, shopify_order_id, invoice_id, order_label, created_by_name)
    values (p_title, p_due, p_assigned_to, norm_phone(p_phone), coalesce(p_name, ''), p_shopify_order_id, p_invoice_id, coalesce(p_label, ''), _my_name());
  else
    perform _need('customers.all');
    update followup_tasks set title = p_title, due_date = p_due, assigned_to = p_assigned_to where id = p_id and status = 'open';
  end if;
  if p_assigned_to is not null and p_assigned_to <> auth.uid() then
    insert into notifications (member_id, title, body, link) values (p_assigned_to, 'Follow-up assigned to you', p_title, '/follow-ups');
  end if;
end $$;

create function close_followup(p_id uuid, p_outcome text, p_note text default '') returns text
language plpgsql security definer set search_path = public as $$
declare v followup_tasks; v_limit int := (select no_answer_limit from app_settings);
begin
  select * into v from followup_tasks where id = p_id for update;
  if not found or not (can('customers.all') or (can('customers.view') and v.assigned_to = auth.uid())) then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
  if v.status = 'done' then raise exception 'This follow-up is already closed'; end if;
  if p_outcome is null or p_outcome not in ('reached','no_answer','promised_reorder','complaint','not_interested') then raise exception 'Choose an outcome'; end if;
  if p_outcome = 'no_answer' and v.attempts + 1 < v_limit then
    update followup_tasks set attempts = attempts + 1, outcome = p_outcome, note = concat_ws(E'\n', nullif(note, ''), nullif(p_note, '')),
      due_date = (now() at time zone 'Asia/Kolkata')::date + 1 where id = p_id;
    return 'reopened';
  end if;
  update followup_tasks set status = 'done', attempts = attempts + 1, outcome = p_outcome, note = concat_ws(E'\n', nullif(note, ''), nullif(p_note, '')),
    closed_at = now(), closed_by_name = _my_name() where id = p_id;
  return 'closed';
end $$;

create function log_message(p_phone text, p_label text, p_template text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _need('customers.view');
  insert into message_log (phone_key, order_label, template_name, sent_by, sent_by_name) values (norm_phone(p_phone), coalesce(p_label, ''), coalesce(p_template, ''), auth.uid(), _my_name());
end $$;

-- ---------- daily check: off switch, preview, log, alert on failure ----------
create table automation_log (
  id bigint generated always as identity primary key, at timestamptz not null default now(), job text not null,
  dry_run boolean not null, ok boolean not null, summary jsonb not null default '{}', error text
);

create function _followup_candidates() returns table (rule text, shopify_order_id uuid, invoice_id uuid, label text, name text, phone text, title text)
language sql stable security definer set search_path = public as $$
  with s as (select * from app_settings)
  select 'delivered', o.id, null::uuid, o.order_number, o.customer_name, o.phone_key, 'Ask how the order went' from shopify_orders o, s
    where s.followup_delivered_days is not null and o.workflow_status = 'delivered' and o.cancelled_at is null
    and o.workflow_updated_at between now() - interval '14 days' and now() - make_interval(days => s.followup_delivered_days)
  union all select 'delivered', null, i.id, i.invoice_ref, i.customer_name_snapshot, i.phone_key, 'Ask how the order went' from invoices i, s
    where i.status = 'delivered' and i.updated_at between now() - interval '14 days' and now() - make_interval(days => s.followup_delivered_days)
  union all select 'delay', o.id, null, o.order_number, o.customer_name, o.phone_key, 'Delivery delayed: check with the courier and tell the customer' from shopify_orders o, s
    where o.workflow_status = 'shipped' and o.cancelled_at is null and o.workflow_updated_at between now() - interval '30 days' and now() - make_interval(days => s.stale_days)
  union all select 'uncaptured', o.id, null, o.order_number, o.customer_name, o.phone_key, 'Payment not captured: check it in Shopify' from shopify_orders o
    where o.financial_status = 'AUTHORIZED' and o.cancelled_at is null and o.shopify_created_at between now() - interval '14 days' and now() - interval '1 day'
  union all select 'return_received', r.shopify_order_id, r.invoice_id, r.order_label, r.customer_name, r.phone_key, 'Return received: update the customer' from returns r
    where r.received_at > now() - interval '14 days' and (r.shopify_order_id is not null or r.invoice_id is not null)
  union all select 'refund_pending', r.shopify_order_id, r.invoice_id, r.order_label, r.customer_name, r.phone_key, 'Refund approved: complete it and tell the customer' from returns r
    where r.credit_status = 'approved' and r.status <> 'closed' and (r.shopify_order_id is not null or r.invoice_id is not null)
  union all select 'reorder', o.id, null, o.order_number, o.customer_name, o.phone_key, 'Tea or chocolate order 45 days ago: offer a reorder' from shopify_orders o
    where o.shopify_created_at between now() - interval '52 days' and now() - interval '45 days' and o.cancelled_at is null and o.phone_key <> ''
    and exists (select 1 from shopify_order_items it where it.order_id = o.id and it.title ~* '(tea|chocolate)')
    and not exists (select 1 from shopify_orders n where n.phone_key = o.phone_key and n.shopify_created_at > o.shopify_created_at)
$$;

create function run_daily_check(p_dry_run boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_sum jsonb; v_n int; v_err text; d record;
begin
  perform _need('orders.manage');
  if not p_dry_run then
    if not (select followup_rules_on from app_settings) then return jsonb_build_object('skipped', 'The daily check is switched off'); end if;
    perform pg_advisory_xact_lock(hashtext('ops_daily_check'));
    if exists (select 1 from automation_log where job = 'daily check' and not dry_run and ok
      and (at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date) then
      return jsonb_build_object('skipped', 'Already run today'); end if;
  end if;
  begin
    select coalesce(jsonb_object_agg(rule, n), '{}') into v_sum from (
      select c.rule, count(*) n from _followup_candidates() c where not exists (select 1 from followup_tasks f where f.rule = c.rule
        and (f.shopify_order_id = c.shopify_order_id or f.invoice_id = c.invoice_id)) group by 1) x;
    if not p_dry_run then
      insert into followup_tasks (rule, shopify_order_id, invoice_id, order_label, customer_name, phone_key, title, created_by_name)
        select rule, shopify_order_id, invoice_id, coalesce(label, ''), coalesce(name, ''), coalesce(phone, ''), title, 'Daily check' from _followup_candidates()
        on conflict do nothing;
      get diagnostics v_n = row_count;
      if v_n > 0 then perform _notify('customers.all', v_n || ' new follow-ups', '', '/follow-ups'); end if;
      select count(*) into v_n from stock_batches where quantity > 0 and best_before <= current_date + (select expiry_alert_days from app_settings);
      if v_n > 0 then perform _notify('stock.change', v_n || ' batches near or past expiry', '', '/batches'); end if;
      for d in select name, expires_on from documents where expires_on <= current_date + 30 loop
        perform _notify('users.manage', 'Document expiring: ' || d.name, to_char(d.expires_on, 'DD Mon YYYY'), '/documents');
      end loop;
    end if;
    insert into automation_log (job, dry_run, ok, summary) values ('daily check', p_dry_run, true, v_sum);
    return jsonb_build_object('dryRun', p_dry_run, 'followups', v_sum);
  exception when others then
    v_err := sqlerrm;
  end;
  insert into automation_log (job, dry_run, ok, error) values ('daily check', p_dry_run, false, v_err);
  perform _notify('users.manage', 'Daily check failed', v_err, '/sync-health');
  return jsonb_build_object('error', v_err);
end $$;

-- ---------- unified order list and search ----------
create view orders_view as
select so.id, 'shopify'::text as channel, so.order_number as label, so.shopify_created_at as created_at, so.customer_name, so.customer_phone, so.phone_key,
  case when so.cancelled_at is not null then 'Cancelled'
    when exists (select 1 from order_requests r where r.shopify_order_id = so.id and r.kind = 'cancel' and r.status = 'approved') then 'Cancelled'
    when exists (select 1 from returns r where r.shopify_order_id = so.id and r.status in ('received','inspected')) then 'Return received'
    when exists (select 1 from returns r where r.shopify_order_id = so.id and r.status = 'closed') then 'Closed'
    when so.workflow_status = 'delivered' then 'Delivered'
    when so.workflow_status = 'shipped' and s.id is not null then 'In transit'
    when so.workflow_status = 'shipped' or (so.fulfillment_status = 'FULFILLED' and so.workflow_status in ('new','packing')) then 'Dispatched'
    when exists (select 1 from order_requests r where r.shopify_order_id = so.id and r.kind = 'hold' and r.status = 'open') then 'On hold'
    when so.workflow_status = 'packed' then 'Packed' when so.financial_status in ('PENDING','VOIDED','REFUNDED') then 'Payment pending'
    when so.workflow_status = 'packing' then 'Ready to pack' else 'New' end as status,
  case so.financial_status when 'PAID' then 'Paid' when 'AUTHORIZED' then 'Not captured' when 'PENDING' then 'Payment pending'
    when 'REFUNDED' then 'Refunded' when 'PARTIALLY_REFUNDED' then 'Part refunded' when 'VOIDED' then 'Voided' else 'Unknown' end as payment,
  s.courier_name, s.tracking_number, so.workflow_updated_at as status_at,
  case when (select can('orders.value')) then so.total_price end as total, ''::text as source
from shopify_orders so left join shipments s on s.shopify_order_id = so.id where (select can('orders.view'))
union all
select i.id, 'direct', coalesce(i.invoice_ref, 'INV-' || i.invoice_number, 'Draft'), i.created_at, i.customer_name_snapshot, i.customer_phone_snapshot, i.phone_key,
  case when i.status = 'cancelled' then 'Cancelled'
    when exists (select 1 from returns r where r.invoice_id = i.id and r.status in ('received','inspected')) then 'Return received'
    when exists (select 1 from returns r where r.invoice_id = i.id and r.status = 'closed') then 'Closed'
    when i.status = 'delivered' then 'Delivered' when i.status = 'shipped' then 'In transit'
    when exists (select 1 from order_requests r where r.invoice_id = i.id and r.kind = 'hold' and r.status = 'open') then 'On hold'
    when i.status = 'draft' then 'New' when i.packed_at is not null then 'Packed' else 'Ready to pack' end,
  case when i.payment_status = 'paid' then 'Paid' else 'Payment pending' end,
  s.courier_name, s.tracking_number, i.updated_at, case when (select can('invoices.draft')) then i.total end, i.source
from invoices i left join shipments s on s.invoice_id = i.id
where (select can('orders.view')) and (i.status <> 'draft' or (select can('invoices.draft')));

create function global_search(p_query text) returns table (kind text, id text, title text, subtitle text)
language plpgsql stable security definer set search_path = public as $$
declare q text := lower(btrim(coalesce(p_query, ''))); d text := regexp_replace(coalesce(p_query, ''), '\D', '', 'g');
begin
  if my_role() is null or length(q) < 2 then return; end if;
  q := replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_');
  return query (select o.channel, o.id::text, o.label || ' · ' || coalesce(o.customer_name, ''), o.status || coalesce(' · ' || o.tracking_number, '') from orders_view o
    where lower(o.label) like '%' || q || '%' or lower(o.customer_name) like '%' || q || '%' or lower(o.tracking_number) like '%' || q || '%'
      or (length(d) >= 5 and o.phone_key like '%' || right(d, 10) || '%') order by o.created_at desc limit 8);
  if can('stock.view') then
    return query (select 'product'::text, p.id::text, p.name, p.sku from products p where lower(p.name) like '%' || q || '%' or lower(p.sku) like '%' || q || '%' order by p.name limit 6);
  end if;
  if can('customers.view') then
    return query (select 'customer'::text, c.phone_key, c.name, c.phone_key from list_customers(p_query) c limit 5);
  end if;
end $$;

-- ---------- home and reports ----------
create function home_summary() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb := '{}'; v_today timestamptz := date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'; s app_settings; v_role text := my_role();
begin
  if v_role is null then raise exception 'Not a team member'; end if;
  select * into s from app_settings;
  if can('orders.pack') then
    v := v || (select jsonb_build_object('toPack', count(*) filter (where stage = 'to_pack' and not on_hold and not payment_problem),
      'overdue', count(*) filter (where stage = 'to_pack' and not on_hold and not payment_problem and created_at < now() - interval '24 hours'),
      'packed', count(*) filter (where stage = 'packed'), 'noTracking', count(*) filter (where stage = 'packed' and tracking_number is null),
      'stale', count(*) filter (where stage = 'shipped' and stage_at < now() - make_interval(days => s.stale_days) and stage_at > now() - interval '30 days'),
      'onHold', count(*) filter (where on_hold and stage in ('to_pack','packed'))) from pack_orders_view);
    v := v || jsonb_build_object('returnsToInspect', (select count(*) from returns r where r.status in ('reported','received') and not exists (select 1 from return_items i where i.return_id = r.id)),
      'returnsWeek', (select count(*) from returns where created_at > now() - interval '7 days'),
      'openManifests', (select count(*) from manifests where status = 'open'));
  end if;
  if can('stock.request') then
    v := v || jsonb_build_object('lowStock', (select count(*) from products where has_been_counted and quantity <= low_stock_threshold),
      'nearExpiry', (select count(*) from stock_batches where quantity > 0 and best_before <= current_date + s.expiry_alert_days));
  end if;
  if can('customers.view') then
    v := v || (select jsonb_build_object('followupsDue', count(*) filter (where due_date <= (now() at time zone 'Asia/Kolkata')::date),
      'followupsOverdue', count(*) filter (where due_date < (now() at time zone 'Asia/Kolkata')::date)) from followup_tasks
      where status = 'open' and (can('customers.all') or assigned_to = auth.uid()));
  end if;
  if can('approvals.decide') then
    v := v || jsonb_build_object('approvals', (select count(*) from approvals where status = 'pending' and (can('approvals.admin') or not admin_only and requested_by is distinct from auth.uid())));
  end if;
  if can('orders.value') then
    v := v || jsonb_build_object('uncaptured', (select count(*) from shopify_orders where financial_status = 'AUTHORIZED' and cancelled_at is null and shopify_created_at > now() - interval '30 days'),
      'salesToday', (select coalesce(jsonb_agg(x), '[]') from (
        select 'Shopify' as channel, count(*) as orders, coalesce(sum(total_price), 0) as amount from shopify_orders where shopify_created_at >= v_today and cancelled_at is null and financial_status in ('PAID','AUTHORIZED','PARTIALLY_REFUNDED')
        union all select 'Direct: ' || coalesce(e.legal_name, 'No company'), count(*), sum(i.total) from invoices i left join legal_entities e on e.id = i.entity_id where i.created_at >= v_today and i.status not in ('draft','cancelled') group by e.legal_name
        union all select channel, order_count, null from daily_order_counts where order_date = (now() at time zone 'Asia/Kolkata')::date and order_count > 0 and channel <> 'Direct') x));
  end if;
  return v || jsonb_build_object('dailyCheckDue', can('orders.manage') and s.followup_rules_on and not exists (select 1 from automation_log where job = 'daily check' and not dry_run
    and (at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date));
end $$;

create function report_business(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a timestamptz := p_from::timestamp at time zone 'Asia/Kolkata'; b timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
begin
  perform _need('reports.view');
  if p_to < p_from or p_to - p_from > 400 then raise exception 'Choose a period of up to 400 days'; end if;
  return jsonb_build_object(
  'channels', (select coalesce(jsonb_agg(x order by orders desc), '[]') from (
    select 'Shopify' as channel, count(*) as orders, coalesce(sum(total_price), 0) as amount, coalesce(sum(total_price) filter (where financial_status = 'AUTHORIZED'), 0) as uncaptured
      from shopify_orders where shopify_created_at >= a and shopify_created_at < b and cancelled_at is null and financial_status in ('PAID','AUTHORIZED','PARTIALLY_REFUNDED')
    union all select 'Direct: ' || coalesce(e.legal_name, 'No company'), count(*), sum(i.total), 0 from invoices i left join legal_entities e on e.id = i.entity_id
      where i.created_at >= a and i.created_at < b and i.status not in ('draft','cancelled') group by e.legal_name
    union all select channel, sum(order_count), null, null from daily_order_counts where order_date between p_from and p_to and channel <> 'Direct' group by channel having sum(order_count) > 0) x),
  'days', (select coalesce(jsonb_agg(x order by day), '[]') from (select day, sum(n) as orders from (
    select (shopify_created_at at time zone 'Asia/Kolkata')::date as day, 1 as n from shopify_orders where shopify_created_at >= a and shopify_created_at < b and cancelled_at is null and financial_status in ('PAID','AUTHORIZED','PARTIALLY_REFUNDED')
    union all select (created_at at time zone 'Asia/Kolkata')::date, 1 from invoices where created_at >= a and created_at < b and status not in ('draft','cancelled')
    union all select order_date, order_count from daily_order_counts where order_date between p_from and p_to and channel <> 'Direct') d group by day) x),
  'skus', (select coalesce(jsonb_agg(x order by units desc), '[]') from (select title, sku, sum(q) as units, sum(v) as amount from (
    select oi.title || case when oi.variant_title <> '' then ' (' || oi.variant_title || ')' else '' end as title, oi.sku, oi.quantity as q, oi.quantity * oi.unit_price as v from shopify_order_items oi join shopify_orders o on o.id = oi.order_id
      where o.shopify_created_at >= a and o.shopify_created_at < b and o.cancelled_at is null and o.financial_status in ('PAID','AUTHORIZED','PARTIALLY_REFUNDED')
    union all select ii.name_snapshot, coalesce(p.sku, ''), ii.quantity, ii.line_total from invoice_items ii join invoices i on i.id = ii.invoice_id left join products p on p.id = ii.product_id
      where i.created_at >= a and i.created_at < b and i.status not in ('draft','cancelled')) y group by title, sku order by 3 desc limit 50) x),
  'dispatch', (select jsonb_build_object('dispatched', count(*), 'within24', count(*) filter (where e.at - o.shopify_created_at <= interval '24 hours'),
      'medianHours', round((percentile_cont(0.5) within group (order by extract(epoch from e.at - o.shopify_created_at)) / 3600)::numeric, 1),
      'withTracking', count(*) filter (where s.id is not null))
    from shopify_orders o join lateral (select min(at) as at from order_events where shopify_order_id = o.id and event = 'Dispatched') e on e.at is not null
    left join shipments s on s.shopify_order_id = o.id where o.shopify_created_at >= a and o.shopify_created_at < b),
  'returns', (select coalesce(jsonb_agg(x order by returns desc), '[]') from (select channel, coalesce(nullif(courier_name, ''), 'Not recorded') as courier, reason,
      count(*) filter (where kind = 'return') as returns, count(*) filter (where kind = 'rto') as rto from returns where created_at >= a and created_at < b group by 1, 2, 3) x),
  'couriers', (select coalesce(jsonb_agg(x order by parcels desc), '[]') from (select s.courier_name as courier, count(*) as parcels,
      count(*) filter (where o.workflow_status = 'delivered' or i.status = 'delivered') as delivered,
      count(*) filter (where exists (select 1 from returns r where r.kind = 'rto' and (r.shopify_order_id = s.shopify_order_id or r.invoice_id = s.invoice_id))) as rto,
      round(avg(extract(epoch from o.workflow_updated_at - e.at) / 86400) filter (where o.workflow_status = 'delivered')::numeric, 1) as avg_days
    from shipments s left join shopify_orders o on o.id = s.shopify_order_id left join invoices i on i.id = s.invoice_id
    left join lateral (select min(at) as at from order_events where shopify_order_id = s.shopify_order_id and event = 'Dispatched') e on true
    where s.created_at >= a and s.created_at < b group by 1) x),
  'stock', (select coalesce(jsonb_agg(x order by days_idle desc nulls first), '[]') from (select p.id, p.name, p.sku, p.quantity, p.unit,
      current_date - (max(m.timestamp) filter (where m.quantity < 0))::date as days_idle,
      coalesce(-sum(m.quantity) filter (where m.reason = 'sold' and m.timestamp > now() - interval '30 days'), 0) as sold_30
    from products p left join movements m on m.product_id = p.id where p.quantity > 0 group by p.id) x));
end $$;

-- Cost and margin: only for people allowed to see cost.
create function report_margin(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a timestamptz := p_from::timestamp at time zone 'Asia/Kolkata'; b timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
begin
  perform _need('cost.view');
  return jsonb_build_object(
  'stockValue', (select coalesce(sum(p.quantity * c.unit_cost), 0) from products p join price_costs c on c.product_id = p.id),
  'withoutCost', (select count(*) from products p left join price_costs c on c.product_id = p.id where coalesce(c.unit_cost, 0) = 0),
  'unmappedLines', (select count(*) from shopify_order_items oi join shopify_orders o on o.id = oi.order_id where oi.product_id is null and o.shopify_created_at >= a and o.shopify_created_at < b),
  'skus', (select coalesce(jsonb_agg(x order by margin), '[]') from (select p.id, p.name, p.sku, sum(y.q) as units, sum(y.v) as sales, sum(y.q) * c.unit_cost as cost, sum(y.v) - sum(y.q) * c.unit_cost as margin from (
    select oi.product_id, oi.quantity * coalesce(sm.quantity_multiplier, 1) as q, oi.quantity * oi.unit_price as v from shopify_order_items oi join shopify_orders o on o.id = oi.order_id left join shopify_sku_map sm on sm.shopify_sku = oi.sku
      where o.shopify_created_at >= a and o.shopify_created_at < b and o.cancelled_at is null and o.financial_status in ('PAID','AUTHORIZED','PARTIALLY_REFUNDED')
    union all select ii.product_id, ii.quantity, ii.line_total from invoice_items ii join invoices i on i.id = ii.invoice_id where i.created_at >= a and i.created_at < b and i.status not in ('draft','cancelled')) y
    join products p on p.id = y.product_id join price_costs c on c.product_id = p.id and c.unit_cost > 0 group by p.id, c.unit_cost) x));
end $$;

create function reorder_suggestions() returns table (product_id uuid, name text, sku text, unit text, quantity numeric, threshold numeric, reserved numeric, used_30 numeric, suggested numeric, supplier_id uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  perform _need('purchasing.view');
  -- 30 days of cover at the recent rate, half as much again in the Ooty season (April, May, December)
  return query select * from (select p.id, p.name, p.sku, p.unit, p.quantity, p.low_stock_threshold, r.qty, u.qty,
    greatest(0, ceil(greatest(u.qty * case when extract(month from now()) in (4, 5, 12) then 1.5 else 1 end, p.low_stock_threshold) + r.qty - p.quantity)) as sug, p.supplier_id
  from products p
  cross join lateral (select coalesce(sum(l.quantity), 0) qty from consignment_lines l join consignments c on c.id = l.consignment_id where l.product_id = p.id and c.status in ('planned','ready')) r
  cross join lateral (select coalesce(-sum(m.quantity), 0) qty from movements m where m.product_id = p.id and m.quantity < 0 and m.reason in ('sold','consignment') and m.timestamp > now() - interval '30 days') u) x
  where x.sug > 0 order by x.sug desc;
end $$;

create function list_members() returns table (id uuid, name text, title text, access_role text, active boolean, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if my_role() is null then raise exception 'Not a team member'; end if;
  return query select t.id, t.name, t.title, t.access_role, t.active, case when can('users.manage') then u.last_sign_in_at end
    from team_members t left join auth.users u on u.id = t.id order by t.name;
end $$;

create function set_member_active(p_member uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  perform _need('users.manage');
  if p_member = auth.uid() then raise exception 'You cannot switch off your own account'; end if;
  select access_role into v from team_members where id = p_member;
  if v = 'owner' and my_role() <> 'owner' then raise exception 'Only an owner can change an owner'; end if;
  update team_members set active = p_active where id = p_member;
  perform _audit(case when p_active then 'user.switched_on' else 'user.switched_off' end, 'team_members', p_member::text);
end $$;

-- ---------- access ----------
select _enable('customer_profiles', '(select can(''customers.view'')) and can_see_customer(phone_key)');
select _enable('followup_tasks', '(select can(''customers.all'')) or ((select can(''customers.view'')) and assigned_to = (select auth.uid()))');
select _enable('message_templates', '(select can(''customers.view''))');
select _enable('message_log', '(select can(''customers.view'')) and can_see_customer(phone_key)');
select _enable('approvals', '(select can(''approvals.decide'')) or requested_by = (select auth.uid())');
select _enable('stock_batches', '(select can(''stock.view''))');
select _enable('pack_checks', '(select can(''orders.pack''))');
select _enable('manifests', '(select can(''orders.pack''))');
select _enable('manifest_items', '(select can(''orders.pack''))');
select _enable('returns', '(select can(''returns.handle''))');
select _enable('return_items', '(select can(''returns.handle''))');
select _enable('credit_notes', '(select can(''invoices.confirm''))');
select _enable('count_sessions', '(select can(''stock.request''))');
select _enable('count_lines', '(select can(''stock.request''))');
select _enable('consignments', '(select can(''purchasing.view''))');
select _enable('consignment_lines', '(select can(''purchasing.view''))');
select _enable('documents', '(select can(''settings.edit''))');
select _enable('automation_log', '(select can(''settings.edit''))');
grant insert, update on message_templates, documents to authenticated;
grant delete on documents to authenticated;
create policy "add" on message_templates for insert to authenticated with check ((select can('orders.manage')));
create policy "edit" on message_templates for update to authenticated using ((select can('orders.manage'))) with check ((select can('orders.manage')));
create policy "add" on documents for insert to authenticated with check ((select can('settings.edit')));
create policy "edit" on documents for update to authenticated using ((select can('settings.edit'))) with check ((select can('settings.edit')));
create policy "delete" on documents for delete to authenticated using ((select can('settings.edit')));
revoke all on orders_view from public, anon, authenticated;
grant select on orders_view to authenticated;
create trigger audit_row after insert or update or delete on documents for each row execute function _audit_row();
create trigger audit_row after insert or update on message_templates for each row execute function _audit_row();

select _lock_functions();
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
    'add_production','receive_po_with_batches','request_adjustment','complete_pack','create_manifest','scan_manifest','close_manifest','open_return','receive_return',
    'inspect_return','request_credit','close_return','request_on_order','close_order_request','start_count','submit_count','decide_approval','save_consignment',
    'set_consignment_check','set_consignment_status','can_see_customer','list_customers','save_customer_profile','save_followup','close_followup','log_message',
    'run_daily_check','global_search','home_summary','report_business','report_margin','reorder_suggestions','list_members','set_member_active') loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
alter publication supabase_realtime add table approvals, followup_tasks, returns, manifests, manifest_items;
insert into couriers (name, sort_order) select 'iCarry', 0 where not exists (select 1 from couriers where lower(name) = 'icarry');
commit;
select 'OPS BLOCK 3 APPLIED' as status;
