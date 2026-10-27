-- COMBINED ROLLBACK — undoes the Team Board Stage A SQL AND the
-- access-control pack, in the safe order (Stage A first, because its
-- policies and tables rely on the pack). Paste this whole file into its
-- own SQL Editor tab and click Run.
--
-- WARNING — THIS IS DESTRUCTIVE AND REOPENS SECURITY GAPS.
--   Part 1 DELETES every announcement, every "seen by" record and every
--   order note (including hidden ones). Export them first if they matter.
--   Part 2 puts back the looser policies/views/functions: any signed-in
--   account (even without a team_members row) can read and change data
--   again, and the stock functions trust client-supplied names again.
-- Only run this if the pack/Stage A has to be fully undone. To undo only
-- part of it, delete the parts you do not want before running.
--
-- It is safe to run even if only some of it was applied (everything uses
-- IF EXISTS / replace-in-place). The last statement is a check that ends
-- with RAISE EXCEPTION so the result always shows in the SQL Editor — a
-- red box saying "RESULT: ALL PASS" is the success message. The undo
-- itself is already committed by then.

-- ============================ PART 1 — Stage A ============================
-- Dropping the tables also removes their policies and takes them out of
-- the Realtime publication.
begin;

drop function if exists set_notice_pinned(uuid, boolean);
drop function if exists edit_notice(uuid, text);
drop function if exists hide_notice(uuid, text);
drop function if exists unhide_notice(uuid);
drop function if exists hide_order_note(uuid, text);
drop function if exists unhide_order_note(uuid);

drop table if exists team_notice_seen;
drop table if exists order_notes;
drop table if exists team_notices;

commit;

-- ===================== PART 2a — policies (block 1) =======================
begin;

alter policy "team full access" on customers to public
  using (( select auth.role()) = 'authenticated')
  with check (( select auth.role()) = 'authenticated');
alter policy "team full access" on daily_order_counts to public
  using (( select auth.role()) = 'authenticated')
  with check (( select auth.role()) = 'authenticated');
alter policy "team full access" on invoice_items to public
  using (( select auth.role()) = 'authenticated')
  with check (( select auth.role()) = 'authenticated');
alter policy "team full access" on invoices to public
  using (( select auth.role()) = 'authenticated')
  with check (( select auth.role()) = 'authenticated');
alter policy "team full access" on movements to public
  using (( select auth.role()) = 'authenticated')
  with check (( select auth.role()) = 'authenticated');
alter policy "team full access" on products to public
  using (( select auth.role()) = 'authenticated')
  with check (( select auth.role()) = 'authenticated');
alter policy "team full access" on purchase_orders to public
  using (( select auth.role()) = 'authenticated')
  with check (( select auth.role()) = 'authenticated');
alter policy "team full access" on suppliers to public
  using (( select auth.role()) = 'authenticated')
  with check (( select auth.role()) = 'authenticated');

alter policy "team members readable by any signed-in user" on team_members to public
  using (( select auth.role()) = 'authenticated');

alter policy "team members can read couriers" on couriers to authenticated
  using (true);
alter policy "team members can read shipments" on shipments to authenticated
  using (true);
alter policy "team members can read shopify_settings" on shopify_settings to authenticated
  using (true);
alter policy "ping readable" on shopify_sync_ping to public
  using (( select auth.role()) = 'authenticated');

drop function if exists public.is_team_member(uuid);

commit;

-- ======================== PART 2b — views (block 2) =======================
begin;

create or replace view shopify_orders_view as
 SELECT so.id,
    so.shopify_order_id,
    so.order_number,
    so.shopify_created_at,
    so.shopify_updated_at,
    so.cancelled_at,
    so.fulfillment_status,
    so.customer_name,
    so.customer_phone,
    so.customer_email,
    so.shipping_address,
    so.billing_address,
    so.tags,
    so.note,
    so.workflow_status,
    so.workflow_updated_by,
    so.workflow_updated_at,
    so.synced_at,
        CASE
            WHEN (tm.role = 'admin'::text) THEN so.financial_status
            ELSE NULL::text
        END AS financial_status,
        CASE
            WHEN (tm.role = 'admin'::text) THEN so.currency
            ELSE NULL::text
        END AS currency,
        CASE
            WHEN (tm.role = 'admin'::text) THEN so.subtotal_price
            ELSE NULL::numeric
        END AS subtotal_price,
        CASE
            WHEN (tm.role = 'admin'::text) THEN so.total_tax
            ELSE NULL::numeric
        END AS total_tax,
        CASE
            WHEN (tm.role = 'admin'::text) THEN so.total_price
            ELSE NULL::numeric
        END AS total_price,
    ((so.cancelled_at IS NOT NULL) OR (so.financial_status = ANY (ARRAY['PENDING'::text, 'VOIDED'::text, 'REFUNDED'::text]))) AS payment_hold,
    (so.financial_status = 'AUTHORIZED'::text) AS is_cod,
    so.workflow_hold_override_reason,
    so.workflow_hold_override_by,
    so.workflow_hold_override_at
   FROM (shopify_orders so
     LEFT JOIN team_members tm ON ((tm.id = ( SELECT auth.uid() AS uid))));

create or replace view shopify_order_items_view as
 SELECT oi.id,
    oi.order_id,
    oi.shopify_line_item_id,
    oi.sku,
    oi.title,
    oi.variant_title,
    oi.quantity,
    oi.unfulfilled_quantity,
    oi.product_id,
        CASE
            WHEN (tm.role = 'admin'::text) THEN oi.unit_price
            ELSE NULL::numeric
        END AS unit_price
   FROM (shopify_order_items oi
     LEFT JOIN team_members tm ON ((tm.id = ( SELECT auth.uid() AS uid))));

commit;

-- ===================== PART 2c — functions (block 3) ======================
-- Back to the original bodies: no team_members guard, and the member
-- name/role come from the parameters again.
begin;

create or replace function public.adjust_stock(p_product_id uuid, p_delta numeric, p_reason text, p_note text, p_member_name text, p_member_role text, p_po_id uuid DEFAULT NULL::uuid)
 RETURNS products
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_product products;
begin
  update products
    set quantity = greatest(0, quantity + p_delta),
        has_been_counted = true,
        updated_at = now()
    where id = p_product_id
    returning * into v_product;

  if not found then
    raise exception 'Product not found';
  end if;

  insert into movements (product_id, type, quantity, reason, note, member_name, member_role, po_id)
  values (
    p_product_id,
    case when p_delta < 0 then 'out' else 'in' end,
    p_delta,
    p_reason,
    p_note,
    p_member_name,
    p_member_role,
    p_po_id
  );

  return v_product;
end;
$function$;

create or replace function public.confirm_direct_order(p_invoice_id uuid, p_member_name text, p_member_role text)
 RETURNS invoices
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_invoice invoices;
  v_item invoice_items%rowtype;
  v_number integer;
begin
  select * into v_invoice from invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if v_invoice.status <> 'draft' then
    raise exception 'This order has already been confirmed';
  end if;

  v_number := nextval('gst_invoice_number_seq');

  for v_item in select * from invoice_items where invoice_id = p_invoice_id
  loop
    if v_item.product_id is not null then
      perform adjust_stock(
        v_item.product_id,
        -v_item.quantity,
        'sold',
        'Direct order INV-' || v_number::text,
        p_member_name,
        p_member_role
      );
    end if;
  end loop;

  update invoices
    set kind = 'gst',
        status = 'confirmed',
        invoice_number = v_number,
        updated_at = now()
    where id = p_invoice_id
    returning * into v_invoice;

  return v_invoice;
end;
$function$;

create or replace function public.receive_purchase_order(p_po_id uuid, p_received jsonb, p_member_name text, p_member_role text)
 RETURNS purchase_orders
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_po purchase_orders;
  v_items jsonb := '[]'::jsonb;
  v_item jsonb;
  v_recv jsonb;
  v_qty numeric;
  v_remaining numeric;
  v_total_ordered numeric := 0;
  v_total_received numeric := 0;
  v_new_status text;
begin
  select * into v_po from purchase_orders where id = p_po_id for update;
  if not found then
    raise exception 'Purchase order not found';
  end if;

  for v_item in select * from jsonb_array_elements(v_po.items)
  loop
    select r into v_recv
      from jsonb_array_elements(p_received) r
      where (r->>'productId')::uuid = (v_item->>'productId')::uuid
      limit 1;

    v_remaining := (v_item->>'qtyOrdered')::numeric - (v_item->>'qtyReceived')::numeric;
    v_qty := least(greatest(0, coalesce((v_recv->>'qty')::numeric, 0)), v_remaining);

    if v_qty > 0 then
      update products
        set quantity = quantity + v_qty, has_been_counted = true, updated_at = now()
        where id = (v_item->>'productId')::uuid;

      insert into movements (product_id, type, quantity, reason, note, member_name, member_role, po_id)
      values ((v_item->>'productId')::uuid, 'in', v_qty, 'received', 'PO receipt', p_member_name, p_member_role, p_po_id);
    end if;

    v_item := jsonb_set(v_item, '{qtyReceived}', to_jsonb(((v_item->>'qtyReceived')::numeric + v_qty)));
    v_items := v_items || jsonb_build_array(v_item);

    v_total_ordered := v_total_ordered + (v_item->>'qtyOrdered')::numeric;
    v_total_received := v_total_received + (v_item->>'qtyReceived')::numeric;
  end loop;

  if v_total_received <= 0 then
    v_new_status := v_po.status;
  elsif v_total_received >= v_total_ordered then
    v_new_status := 'received';
  else
    v_new_status := 'partially_received';
  end if;

  update purchase_orders
    set items = v_items, status = v_new_status, updated_at = now()
    where id = p_po_id
    returning * into v_po;

  return v_po;
end;
$function$;

commit;

-- ============================ PART 3 — check ==============================
do $$
declare
  v_out text := '';
  v_fail int;
  v_def text;
  v_fn text;
begin
  v_out := v_out || E'\n' || (case when to_regclass('public.team_notices') is null
                           and to_regclass('public.team_notice_seen') is null
                           and to_regclass('public.order_notes') is null then 'PASS  ' else 'FAIL  ' end
    || 'stage_a_tables_are_gone');
  v_out := v_out || E'\n' || (case when not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname in
                       ('set_notice_pinned','edit_notice','hide_notice','unhide_notice','hide_order_note','unhide_order_note'))
                     then 'PASS  ' else 'FAIL  ' end || 'stage_a_functions_are_gone');

  select qual into v_def from pg_policies where tablename = 'products' and policyname = 'team full access';
  v_out := v_out || E'\n' || (case when v_def like '%auth.role()%' and v_def not like '%team_members%' then 'PASS  ' else 'FAIL  ' end
    || 'products_policy_is_back_to_authenticated_only');

  v_out := v_out || E'\n' || (case when pg_get_viewdef('public.shopify_orders_view'::regclass) ilike '%left join%' then 'PASS  ' else 'FAIL  ' end
    || 'shopify_orders_view_is_back_to_left_join');
  v_out := v_out || E'\n' || (case when pg_get_viewdef('public.shopify_order_items_view'::regclass) ilike '%left join%' then 'PASS  ' else 'FAIL  ' end
    || 'shopify_order_items_view_is_back_to_left_join');

  foreach v_fn in array array['adjust_stock','confirm_direct_order','receive_purchase_order'] loop
    select pg_get_functiondef(p.oid) into v_def
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = v_fn;
    v_out := v_out || E'\n' || (case when v_def not ilike '%not a team member%' then 'PASS  ' else 'FAIL  ' end
      || v_fn || '_is_back_to_original_body');
  end loop;

  v_out := v_out || E'\n' || (case when to_regprocedure('public.is_team_member(uuid)') is null then 'PASS  ' else 'FAIL  ' end
    || 'is_team_member_is_gone');

  select count(*) into v_fail from unnest(string_to_array(v_out, E'\n')) l where l like 'FAIL%';
  raise exception E'COMBINED ROLLBACK CHECK (the undo above is already committed)\nRESULT: %\n%',
    case when v_fail = 0 then 'ALL PASS' else v_fail || ' FAIL' end,
    v_out;
end $$;
