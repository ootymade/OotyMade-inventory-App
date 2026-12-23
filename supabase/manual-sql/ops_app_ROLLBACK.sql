-- OPERATIONS APP — ROLLBACK of blocks 1, 2 and 3 together.
-- Paste into its own SQL Editor tab and Run. It works whichever of the three
-- blocks were applied, and leaves the access-control pack and the Team Board in place.
--
-- WARNING: this DELETES everything kept only in the new tables: follow-ups,
-- returns, batches, counts, consignments, approvals, manifests, documents,
-- order timeline, notifications and the audit log. Export them first.
-- Kept: products, stock levels and movements, orders, invoices, customers,
-- suppliers, purchase orders, shipments. Cost prices go back where they were.
-- Invoice references (like OMB/26-27/001) are lost, so export invoices first.
begin;

do $$ begin
  if to_regclass('public.audit_log') is null then raise exception 'STOP: the operations app SQL is not applied. Nothing to undo.'; end if;
end $$;

drop view if exists orders_view, pack_items_view, pack_orders_view;

drop trigger if exists consume_batches on movements;
drop trigger if exists move_product_cost on products;
drop trigger if exists initial_stock on products;
drop trigger if exists move_po_cost on purchase_orders;
drop trigger if exists stamp_member on movements;
drop trigger if exists stamp_member on invoices;
drop trigger if exists stamp_member on daily_order_counts;
drop trigger if exists order_event on shopify_orders;
drop trigger if exists order_event on invoices;
drop trigger if exists order_event on shipments;
drop trigger if exists sync_member_role on team_members;
drop trigger if exists audit_row on products;
drop trigger if exists audit_row on movements;
drop trigger if exists audit_row on invoices;
drop trigger if exists audit_row on purchase_orders;
drop trigger if exists audit_row on suppliers;
drop trigger if exists audit_row on customers;
drop trigger if exists audit_row on couriers;

-- cost prices back into their old columns
do $$ begin
  if to_regclass('public.price_costs') is not null then
    update products p set unit_cost = c.unit_cost from price_costs c where c.product_id = p.id;
    update purchase_orders o set items = (select coalesce(jsonb_agg(i || jsonb_build_object('unitCost', coalesce(c.unit_cost, 0)) order by n), '[]')
      from jsonb_array_elements(o.items) with ordinality x(i, n) left join po_costs c on c.po_id = o.id and c.product_id = (i->>'productId')::uuid);
  end if;
end $$;

-- functions: remove the new ones, then give the originals their names back
do $$ declare t record; begin
  for t in select tablename, policyname from pg_policies where schemaname = 'public'
    and tablename = any ('{customers,daily_order_counts,invoice_items,invoices,movements,products,purchase_orders,suppliers}'::text[]) and policyname <> 'team full access' loop
    execute format('drop policy %I on %I', t.policyname, t.tablename);
  end loop;
  for t in select unnest('{customers,daily_order_counts,invoice_items,invoices,movements,products,purchase_orders,suppliers}'::text[]) as tablename loop
    if not exists (select 1 from pg_policies where tablename = t.tablename and policyname = 'team full access') then
      execute format('create policy "team full access" on %I to authenticated using (exists (select 1 from team_members where id = (select auth.uid()))) with check (exists (select 1 from team_members where id = (select auth.uid())))', t.tablename);
    end if;
  end loop;
end $$;
grant insert, update, delete on movements to authenticated;
grant update on invoices, invoice_items to authenticated;

do $$ begin
  if to_regprocedure('public.is_team_member(uuid)') is null then return; end if;
  execute 'create or replace function public.is_team_member(p_uid uuid) returns boolean language sql security definer set search_path = public stable
    as $f$ select exists (select 1 from team_members where id = p_uid) $f$';
  alter policy "team members can read couriers" on couriers using (exists (select 1 from team_members where id = (select auth.uid())));
  alter policy "team members can read shipments" on shipments using (exists (select 1 from team_members where id = (select auth.uid())));
  alter policy "team members can read shopify_settings" on shopify_settings using (exists (select 1 from team_members where id = (select auth.uid())));
  alter policy "ping readable" on shopify_sync_ping using (exists (select 1 from team_members where id = (select auth.uid())));
end $$;
do $$ begin
  if to_regclass('public.team_notices') is null then return; end if;
  alter policy "visible to staff, all to admins" on team_notices using (exists (select 1 from team_members where id = (select auth.uid()))
    and (hidden_at is null or exists (select 1 from team_members where id = (select auth.uid()) and role = 'admin')));
  alter policy "visible to staff, all to admins" on order_notes using (exists (select 1 from team_members where id = (select auth.uid()))
    and (hidden_at is null or exists (select 1 from team_members where id = (select auth.uid()) and role = 'admin')));
  alter policy "team members can read seen" on team_notice_seen using (exists (select 1 from team_members where id = (select auth.uid())));
  alter policy "members mark their own seen" on team_notice_seen with check (team_member_id = (select auth.uid()) and exists (select 1 from team_members where id = (select auth.uid())));
  alter policy "members add notes" on order_notes with check (created_by = (select auth.uid()) and exists (select 1 from team_members where id = (select auth.uid())));
end $$;

do $$ begin
  if to_regclass('public.price_costs') is null then return; end if;
  drop view shopify_orders_view, shopify_order_items_view;
  create view shopify_orders_view as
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
       JOIN team_members tm ON ((tm.id = ( SELECT auth.uid() AS uid))));
  create view shopify_order_items_view as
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
       JOIN team_members tm ON ((tm.id = ( SELECT auth.uid() AS uid))));
  revoke all on shopify_orders_view, shopify_order_items_view from public, anon, authenticated;
  grant select on shopify_orders_view, shopify_order_items_view to authenticated;
end $$;

alter table if exists shopify_orders drop column if exists phone_key;
alter table invoices drop column if exists phone_key, drop column if exists entity_id, drop column if exists invoice_ref, drop column if exists source,
  drop column if exists payment_status, drop column if exists packed_at;
alter table products drop column if exists location, drop column if exists last_counted_at;
alter table customers drop column if exists created_by;
alter table team_members drop column if exists access_role, drop column if exists active;

drop table if exists app_settings, audit_log, notifications, price_costs, po_costs, legal_entities, invoice_series, order_events, order_requests, customer_profiles, followup_tasks, message_templates, message_log, approvals, stock_batches, pack_checks, manifests, manifest_items, returns, return_items, credit_notes, count_sessions, count_lines, consignments, consignment_lines, documents, automation_log cascade;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname = any ('{_sync_member_role,_audit_is_append_only,my_role,perm_roles,can,_need,_my_name,_audit,_notify,set_member_role,log_password_change,update_app_settings,mark_notifications_read,log_export,_lock_functions,_move_product_cost,_move_po_cost,set_product_cost,norm_phone,_next_ref,_event,_order_event_trigger,_audit_row,_stamp_member,_initial_stock,adjust_stock,receive_purchase_order,mark_product_counted,set_product_pack_size,confirm_direct_order,set_shipment,_order_block,set_shopify_order_workflow_status,set_direct_status,set_invoice_paid,_enable,_consume_batches,_add_batch,add_production,receive_po_with_batches,request_adjustment,complete_pack,create_manifest,scan_manifest,close_manifest,open_return,receive_return,_apply_inspection,inspect_return,request_credit,close_return,request_on_order,close_order_request,start_count,_apply_count,submit_count,decide_approval,save_consignment,set_consignment_check,set_consignment_status,_can_see_customer,can_see_customer,list_customers,save_customer_profile,save_followup,close_followup,log_message,_followup_candidates,run_daily_check,global_search,home_summary,report_business,report_margin,reorder_suggestions,list_members,set_member_active}'::text[])
    -- if block 2 was never applied the original stock functions are still in place: keep them
    and (p.proname <> all ('{adjust_stock,receive_purchase_order,confirm_direct_order,set_shopify_order_workflow_status,set_shipment,mark_product_counted,set_product_pack_size}'::text[]) or to_regproc('public._core_adjust_stock') is not null) loop
    execute 'drop function ' || f.sig || ' cascade';
  end loop;
  for f in select p.oid::regprocedure as sig, substr(p.proname, 7) as name from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like '\_core\_%' loop
    execute format('alter function %s rename to %I', f.sig, case f.name when 'set_workflow_status' then 'set_shopify_order_workflow_status' else f.name end);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any ('{adjust_stock,receive_purchase_order,confirm_direct_order,set_shopify_order_workflow_status,set_shipment,mark_product_counted,set_product_pack_size}'::text[]) loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;

commit;

do $$ declare v text := ''; n int; begin
  select count(*) into n from pg_proc where pronamespace = 'public'::regnamespace and (proname like '\_core\_%' or proname in ('my_role','can','_audit'));
  v := v || E'\n' || case when n = 0 then 'PASS' else 'FAIL' end || '  new functions are gone';
  select count(*) into n from pg_policies where policyname = 'team full access';
  v := v || E'\n' || case when n = 8 then 'PASS' else 'FAIL' end || '  the eight team policies are back';
  v := v || E'\n' || case when to_regclass('public.price_costs') is null and to_regclass('public.audit_log') is null then 'PASS' else 'FAIL' end || '  new tables are gone';
  select count(*) into n from pg_proc where pronamespace = 'public'::regnamespace and proname = any ('{adjust_stock,receive_purchase_order,confirm_direct_order,set_shopify_order_workflow_status,set_shipment,mark_product_counted,set_product_pack_size}'::text[]);
  v := v || E'\n' || case when n = 7 then 'PASS' else 'FAIL' end || '  the seven original functions are back';
  raise exception E'RESULT: %', case when v like '%FAIL%' then 'FAILED' else 'ALL PASS (a red box with this text is the success message)' end || v;
end $$;
