-- BLOCK 4 of 4 — VERIFICATION. Run after blocks 1, 2 and 3 (replaces the
-- old block 4). Paste this whole file into its own SQL Editor tab and
-- click Run.
--
-- HOW TO READ THE RESULT: the SQL Editor shows a red error box whose
-- text is the report. That is on purpose: the whole test runs inside one
-- DO block that ends with RAISE EXCEPTION, so (a) the result always
-- shows, and (b) Postgres rolls back EVERYTHING the test did, including
-- the stranger's attempts to plant, rename or delete rows. Nothing is
-- kept. It is not a failure by itself.
--
-- The first line of the report says "RESULT: ALL PASS" or "RESULT: n
-- FAIL". Every line starting with FAIL needs a look — send me that line.
--
-- It pretends to be three people (picked from team_members, nothing is
-- hard-coded): an admin, a staff member, and a stranger (a random id
-- with no team_members row, like team@ after retirement). It never
-- calls confirm_direct_order as a real user, because a sequence number
-- (the invoice number) is not rolled back and would be burned.
do $$
declare
  v_out text := '';
  v_fail int;
  v_admin uuid;
  v_staff uuid;
  v_stranger uuid := '11111111-2222-3333-4444-555555555555';
  v_tbl text[] := array['products','customers','invoices','invoice_items','movements','team_members',
                        'couriers','shipments','shopify_settings','shopify_sync_ping','daily_order_counts',
                        'purchase_orders','suppliers','shopify_orders_view','shopify_order_items_view'];
  v_src text[] := array['products','customers','invoices','invoice_items','movements','team_members',
                        'couriers','shipments','shopify_settings','shopify_sync_ping','daily_order_counts',
                        'purchase_orders','suppliers','shopify_orders','shopify_order_items'];
  v_total bigint[] := '{}';
  v_n bigint;
  i int;
  v_pid uuid;
  v_name text;
  v_title text;
  v_mname text;
  v_mrole text;
  v_def text;
  v_fn text;
  v_ok boolean;
begin
  select id into v_admin from team_members where role = 'admin' order by created_at limit 1;
  select id into v_staff from team_members where role = 'staff' order by created_at limit 1;
  if v_admin is null or v_staff is null then
    raise exception 'VERIFY CANNOT RUN: needs at least one admin and one staff row in team_members (admin=%, staff=%).', v_admin, v_staff;
  end if;

  begin
  -- ---- 0. what the pack changed, read from the catalog (as the owner) ----
  v_out := v_out || E'\n' || (case when to_regprocedure('public.is_team_member(uuid)') is not null then 'PASS  ' else 'FAIL  ' end
    || 'C_is_team_member_exists — block 1 creates it');

  select qual into v_def from pg_policies where tablename = 'products' and policyname = 'team full access';
  v_out := v_out || E'\n' || (case when v_def like '%team_members%' then 'PASS  ' else 'FAIL  ' end
    || 'C_products_policy_requires_team_members — ' || coalesce(v_def, '(policy missing)'));

  v_def := pg_get_viewdef('public.shopify_orders_view'::regclass);
  v_out := v_out || E'\n' || (case when v_def not ilike '%left join%' then 'PASS  ' else 'FAIL  ' end
    || 'C_shopify_orders_view_is_membership_gated — plain JOIN to team_members (block 2)');
  v_def := pg_get_viewdef('public.shopify_order_items_view'::regclass);
  v_out := v_out || E'\n' || (case when v_def not ilike '%left join%' then 'PASS  ' else 'FAIL  ' end
    || 'C_shopify_order_items_view_is_membership_gated — plain JOIN to team_members (block 2)');

  foreach v_fn in array array['adjust_stock','confirm_direct_order','receive_purchase_order'] loop
    select pg_get_functiondef(p.oid) into v_def
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = v_fn;
    v_out := v_out || E'\n' || (case when v_def ilike '%not a team member%' and v_def ilike '%v_title%' then 'PASS  ' else 'FAIL  ' end
      || 'C_rpc_guard_and_server_side_identity — ' || v_fn || ' (block 3)');
  end loop;

  v_out := v_out || E'\n' || (case when to_regprocedure('public.is_team_member(uuid)') is not null and not has_function_privilege('anon', 'public.is_team_member(uuid)', 'EXECUTE') then 'PASS  ' else 'FAIL  ' end
    || 'C_anon_cannot_execute_is_team_member');
  v_out := v_out || E'\n' || (case when not has_function_privilege('anon', 'public.adjust_stock(uuid, numeric, text, text, text, text, uuid)', 'EXECUTE') then 'PASS  ' else 'FAIL  ' end
    || 'C_anon_cannot_execute_adjust_stock');

  -- ---- real totals, read as the owner, to compare against what each role sees ----
  for i in 1 .. array_length(v_src, 1) loop
    execute format('select count(*) from public.%I', v_src[i]) into v_n;
    v_total := v_total || v_n;
  end loop;

  select id into v_pid from products order by created_at limit 1;

  -- ================= ADMIN =================
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

  for i in 1 .. array_length(v_tbl, 1) loop
    execute format('select count(*) from public.%I', v_tbl[i]) into v_n;
    v_out := v_out || E'\n' || (case when v_n = v_total[i] then 'PASS  ' else 'FAIL  ' end
      || format('A_admin_read_%s — sees %s of %s', v_tbl[i], v_n, v_total[i]));
  end loop;
  begin
    execute 'select public.is_team_member($1)' into v_ok using v_admin;
  exception when undefined_function then
    v_ok := (case when 'v_admin' = 'v_admin' then false else true end); -- function missing: report as FAIL below
  end;
  v_out := v_out || E'\n' || (case when v_ok then 'PASS  ' else 'FAIL  ' end || 'A_admin_is_team_member');

  -- ================= STAFF =================
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);

  for i in 1 .. array_length(v_tbl, 1) loop
    execute format('select count(*) from public.%I', v_tbl[i]) into v_n;
    v_out := v_out || E'\n' || (case when v_n = v_total[i] then 'PASS  ' else 'FAIL  ' end
      || format('S_staff_read_%s — sees %s of %s', v_tbl[i], v_n, v_total[i]));
  end loop;

  select count(*) into v_n from shopify_orders_view
    where total_price is not null or financial_status is not null or subtotal_price is not null;
  v_out := v_out || E'\n' || (case when v_n = 0 then 'PASS  ' else 'FAIL  ' end
    || format('S_staff_money_columns_hidden_in_orders_view — %s rows show money', v_n));
  select count(*) into v_n from shopify_order_items_view where unit_price is not null;
  v_out := v_out || E'\n' || (case when v_n = 0 then 'PASS  ' else 'FAIL  ' end
    || format('S_staff_unit_price_hidden_in_items_view — %s rows show a price', v_n));

  -- stock identity: staff sends a FAKE name and role; the log must show the real ones
  if v_pid is null then
    v_out := v_out || E'\n' || 'SKIP  S_staff_rpc_identity_from_server — no product rows to test with';
  else
    perform adjust_stock(v_pid, 1, 'adjustment', 'verify: identity test (rolled back)', 'Fake Name', 'Fake Title');
    select member_name, member_role into v_mname, v_mrole
      from movements where product_id = v_pid and note = 'verify: identity test (rolled back)' order by timestamp desc limit 1;
    select name, title into v_name, v_title from team_members where id = v_staff;
    v_out := v_out || E'\n' || (case when v_mname = v_name and v_mrole = v_title then 'PASS  ' else 'FAIL  ' end
      || format('S_staff_rpc_identity_from_server — log shows "%s" / "%s" (real: "%s" / "%s"), client sent "Fake Name" / "Fake Title"',
                v_mname, v_mrole, v_name, v_title));
  end if;

  -- ================= STRANGER =================
  perform set_config('request.jwt.claims', json_build_object('sub', v_stranger, 'role', 'authenticated')::text, true);

  for i in 1 .. array_length(v_tbl, 1) loop
    execute format('select count(*) from public.%I', v_tbl[i]) into v_n;
    v_out := v_out || E'\n' || (case when v_n = 0 then 'PASS  ' else 'FAIL  ' end
      || format('B_stranger_read_%s — sees %s (must be 0)', v_tbl[i], v_n));
  end loop;
  begin
    execute 'select public.is_team_member($1)' into v_ok using v_stranger;
  exception when undefined_function then
    v_ok := (case when 'v_stranger' = 'v_admin' then false else true end); -- function missing: report as FAIL below
  end;
  v_out := v_out || E'\n' || (case when not v_ok then 'PASS  ' else 'FAIL  ' end || 'B_stranger_is_not_team_member');

  begin
    insert into products (sku, name, quantity) values ('HACK-TEST-FIX-CHECK', 'Intruder product', 1);
    v_out := v_out || E'\n' || 'FAIL  B_stranger_insert_product — insert succeeded (BAD)';
  exception when others then
    v_out := v_out || E'\n' || 'PASS  B_stranger_insert_product — blocked';
  end;

  update products set name = 'tampered by stranger';
  get diagnostics v_n = row_count;
  v_out := v_out || E'\n' || (case when v_n = 0 then 'PASS  ' else 'FAIL  ' end || format('B_stranger_update_products — %s rows changed (must be 0)', v_n));

  delete from movements;
  get diagnostics v_n = row_count;
  v_out := v_out || E'\n' || (case when v_n = 0 then 'PASS  ' else 'FAIL  ' end || format('B_stranger_delete_movements — %s rows deleted (must be 0)', v_n));

  begin
    perform adjust_stock(coalesce(v_pid, gen_random_uuid()), 999, 'hack', 'stranger rpc test', 'Fake Name', 'admin');
    v_out := v_out || E'\n' || 'FAIL  B_stranger_rpc_adjust_stock — succeeded (BAD)';
  exception when others then
    v_out := v_out || E'\n' || (case when sqlerrm like '%Not a team member%' then 'PASS  ' else 'FAIL  ' end
      || 'B_stranger_rpc_adjust_stock — blocked: ' || sqlerrm);
  end;
  begin
    perform receive_purchase_order('00000000-0000-0000-0000-000000000000'::uuid, '[]'::jsonb, 'Fake Name', 'admin');
    v_out := v_out || E'\n' || 'FAIL  B_stranger_rpc_receive_purchase_order — succeeded (BAD)';
  exception when others then
    v_out := v_out || E'\n' || (case when sqlerrm like '%Not a team member%' then 'PASS  ' else 'FAIL  ' end
      || 'B_stranger_rpc_receive_purchase_order — blocked: ' || sqlerrm);
  end;
  begin
    perform confirm_direct_order('00000000-0000-0000-0000-000000000000'::uuid, 'Fake Name', 'admin');
    v_out := v_out || E'\n' || 'FAIL  B_stranger_rpc_confirm_direct_order — succeeded (BAD)';
  exception when others then
    v_out := v_out || E'\n' || (case when sqlerrm like '%Not a team member%' then 'PASS  ' else 'FAIL  ' end
      || 'B_stranger_rpc_confirm_direct_order — blocked: ' || sqlerrm);
  end;

  exception when others then
    -- a crash must still produce a report (with everything checked so far)
    v_out := v_out || E'\n' || ('FAIL  VERIFY_CRASHED — stopped here: ' || sqlerrm);
  end;

  -- ---- summary: always shown, always rolls everything back ----
  execute 'reset role';
  select count(*) into v_fail from unnest(string_to_array(v_out, E'\n')) l where l like 'FAIL%';
  raise exception E'ACCESS-CONTROL VERIFY (everything rolled back)\nRESULT: %\n%',
    case when v_fail = 0 then 'ALL PASS' else v_fail || ' FAIL' end,
    v_out;
end $$;
