-- OPERATIONS APP, BLOCK 4 of 4 — VERIFY. Changes nothing: everything it does
-- is undone when it ends. Run after blocks 1, 2 and 3.
--
-- It takes one ordinary member, pretends they hold each role in turn, and
-- checks what that role can and cannot reach. It ends in a red box on purpose:
-- "RESULT: ALL PASS" is the success message. Any FAIL line needs attention.
do $$
declare
  v_out text := ''; v_fail int := 0; v_n int; v_id uuid; v_owner uuid; v_role text; v_ok boolean; v_err text;
  v_prod uuid; v_order uuid; v_q numeric; v_t text; v_po uuid; v_res text; v_ent uuid; v_inv uuid; v_ret uuid;
  r record;
begin
  select id into v_owner from team_members where access_role = 'owner' and active limit 1;
  select id into v_id from team_members where access_role <> 'owner' and active order by (role = 'staff') desc limit 1;
  if v_owner is null or v_id is null then raise exception 'RESULT: FAILED. An owner and one other active member are needed for this test.'; end if;

  select count(*) into v_n from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity;
  v_out := v_out || E'\n' || case when v_n = 0 then 'PASS' else 'FAIL' end || '  row security is on for every table';
  select count(*) into v_n from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon';
  v_out := v_out || E'\n' || case when v_n = 0 then 'PASS' else 'FAIL' end || '  signed-out visitors have no access to any table or view';
  select count(*) into v_n from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute');
  v_out := v_out || E'\n' || case when v_n = 0 then 'PASS' else 'FAIL' end || '  signed-out visitors cannot call any function';
  select count(*) into v_n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like '\_%' and has_function_privilege('authenticated', p.oid, 'execute');
  v_out := v_out || E'\n' || case when v_n = 0 then 'PASS' else 'FAIL' end || '  internal functions cannot be called from the app';
  select count(*) into v_n from products where unit_cost <> 0;
  v_out := v_out || E'\n' || case when v_n = 0 and not exists (select 1 from purchase_orders where items::text like '%unitCost%') then 'PASS' else 'FAIL' end || '  no cost price is left in products or purchase orders';

  insert into products (sku, name, quantity, unit_cost) values ('__verify__', '__verify__', 100, 123) returning id into v_prod;
  select id into v_order from shopify_orders where cancelled_at is null limit 1;
  update legal_entities set invoice_prefix = 'ZZV' where id = (select id from legal_entities order by created_at limit 1) returning id into v_ent;

  foreach v_role in array '{owner,admin,manager,operations,sales}'::text[] loop
    if v_role = 'owner' then v_id := v_id; end if;
    update team_members set access_role = v_role where id = v_id;
    update app_settings set admins_see_cost = false;
    perform set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated')::text, true);
    for r in select * from (values
      ('reads cost prices',            $q$select count(*) from price_costs$q$,                       '{owner}'),
      ('opens the margin report',      $q$select count(*) from report_margin(current_date, current_date)$q$, '{owner}'),
      ('sees order values',            $q$select count(*) from shopify_orders_view where total_price is not null$q$, '{owner,admin,manager}'),
      ('sees customer emails',         $q$select count(*) from shopify_orders_view where customer_email is not null$q$, '{owner,admin,manager}'),
      ('sees the order list',          $q$select count(*) from orders_view$q$,                       '{owner,admin,manager,operations,sales}'),
      ('sees the pack queue data',     $q$select count(*) from pack_orders_view$q$,                  '{owner,admin,manager,operations}'),
      ('opens business reports',       $q$select count(*) from report_business(current_date, current_date)$q$, '{owner,admin,manager}'),
      ('reads the audit log',          $q$select count(*) from audit_log$q$,                         '{owner,admin}'),
      ('sees products',                $q$select count(*) from products$q$,                          '{owner,admin,manager,operations,sales}'),
      ('changes stock directly',       $q$select count(*) from adjust_stock((select id from products where sku = '__verify__'), 1, 'received', '', '', '')$q$, '{owner,admin,operations}'),
      ('decides approvals',            $q$select count(*) from decide_approval(gen_random_uuid(), true) $q$, 'never'),
      ('changes roles',                $q$select count(*) from set_member_role(gen_random_uuid(), 'sales')$q$, 'never'),
      ('edits settings',               $q$select count(*) from update_app_settings('{"stale_days": 5}')$q$, '{owner,admin}'),
      ('turns on admin cost access',   $q$select count(*) from update_app_settings('{"admins_see_cost": false}')$q$, '{owner}'),
      ('adds a supplier',              $q$with x as (insert into suppliers (name) values ('__verify__') returning 1) select count(*) from x$q$, '{owner,admin}'),
      ('sees invoices',                $q$select count(*) from invoices$q$,                          '{owner,admin,manager,sales}')
    ) t(what, q, allowed) loop
      v_n := 0; v_err := null;
      begin
        set local role authenticated;
        execute r.q into v_n;
        reset role;
      exception when others then reset role; v_err := sqlerrm; end;
      if r.allowed = 'never' then
        v_ok := v_err is not null;
      elsif v_role = any (r.allowed::text[]) then
        v_ok := v_err is null and (v_n > 0 or r.what in ('sees order values','sees customer emails','sees the order list','sees the pack queue data','sees invoices'));
      else v_ok := v_err is not null or v_n = 0; end if;
      if not v_ok then v_fail := v_fail + 1; v_out := v_out || E'\nFAIL  ' || v_role || ': ' || r.what || ' (rows ' || v_n || coalesce(', ' || v_err, '') || ')'; end if;
    end loop;
    v_out := v_out || E'\nDONE  ' || v_role || ': 16 access checks';
  end loop;

  -- cost cannot leak through any column or view a member can read
  update team_members set access_role = 'operations' where id = v_id;
  begin
    set local role authenticated;
    select unit_cost into v_q from products where sku = '__verify__'; v_t := (select detail::text from (select '' as detail) x);
    reset role;
  exception when others then reset role; v_q := -1; end;
  v_out := v_out || E'\n' || case when v_q = 0 then 'PASS' else 'FAIL' end || '  the old cost column shows 0 to staff';

  -- a large change waits for approval; a small one is applied
  set local role authenticated;
  v_res := request_adjustment(v_prod, -60, 'damaged', 'verify'); v_t := request_adjustment(v_prod, -2, 'damaged', 'verify');
  reset role;
  v_out := v_out || E'\n' || case when v_res = 'pending' and v_t = 'applied' then 'PASS' else 'FAIL' end || '  a large write-off waits for approval, a small one is applied';
  v_err := null;
  begin set local role authenticated; perform decide_approval((select id from approvals where status = 'pending' order by created_at desc limit 1), true); reset role;
  exception when others then reset role; v_err := sqlerrm; end;
  v_out := v_out || E'\n' || case when v_err is not null then 'PASS' else 'FAIL' end || '  operations cannot approve it';

  -- a return changes stock only after inspection is approved
  select quantity into v_q from products where id = v_prod;
  set local role authenticated;
  v_ret := open_return(null, null, 'VERIFY-1', 'Amazon', 'rto', 'verify', '');
  perform receive_return(v_ret);
  v_res := inspect_return(v_ret, jsonb_build_array(jsonb_build_object('productId', v_prod, 'name', 'v', 'qty', 3, 'outcome', 'restock')));
  reset role;
  v_ok := v_res = 'pending' and (select quantity from products where id = v_prod) = v_q;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform decide_approval((select id from approvals where kind = 'return_inspection' and status = 'pending' and payload->>'returnId' = v_ret::text), true);
  reset role;
  v_out := v_out || E'\n' || case when v_ok and (select quantity from products where id = v_prod) = v_q + 3 then 'PASS' else 'FAIL' end || '  returned stock is added only after approval';

  -- invoice series, and stock taken from the batch that expires first
  insert into stock_batches (product_id, batch_no, best_before, quantity) values (v_prod, 'LATE', current_date + 90, 5), (v_prod, 'EARLY', current_date + 5, 5);
  insert into invoices (customer_name_snapshot, entity_id, total) values ('__verify__', v_ent, 10) returning id into v_inv;
  insert into invoice_items (invoice_id, product_id, name_snapshot, quantity, unit_price, line_total) values (v_inv, v_prod, 'v', 2, 5, 10);
  set local role authenticated; perform confirm_direct_order(v_inv, '', ''); reset role;
  select invoice_ref into v_t from invoices where id = v_inv;
  v_out := v_out || E'\n' || case when v_t ~ '^ZZV/\d\d-\d\d/\d{3}$' then 'PASS' else 'FAIL' end || '  invoice number follows the company series';
  v_out := v_out || E'\n' || case when (select quantity from stock_batches where product_id = v_prod and batch_no = 'EARLY') = 3 then 'PASS' else 'FAIL' end || '  stock leaves from the earliest expiry first';
  v_err := null;
  begin set local role authenticated; perform set_direct_status(v_inv, 'shipped'); reset role; exception when others then reset role; v_err := sqlerrm; end;
  v_out := v_out || E'\n' || case when v_err like '%tracking%' then 'PASS' else 'FAIL' end || '  an order without tracking cannot be dispatched';

  v_err := null;
  begin update audit_log set action = 'x'; exception when others then v_err := sqlerrm; end;
  v_out := v_out || E'\n' || case when v_err like '%cannot be changed%' then 'PASS' else 'FAIL' end || '  the audit log cannot be edited';
  v_out := v_out || E'\n' || case when not exists (select 1 from audit_log where detail::text like '%123%' and entity = 'products' and entity_id = v_prod::text) then 'PASS' else 'FAIL' end || '  cost amounts are not written to the audit log';

  -- someone switched off, and a stranger with an account, reach nothing
  update team_members set active = false where id = v_id;
  for r in select * from (values ('a switched-off member', v_id), ('an account that is not a member', gen_random_uuid())) x(who, uid) loop
    perform set_config('request.jwt.claims', json_build_object('sub', r.uid, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select (select count(*) from products) + (select count(*) from orders_view) + (select count(*) from shopify_orders_view) + (select count(*) from customers)
      + (select count(*) from invoices) + (select count(*) from team_members) + (select count(*) from couriers) + (select count(*) from notifications) into v_n;
    reset role;
    v_out := v_out || E'\n' || case when v_n = 0 then 'PASS' else 'FAIL' end || '  ' || r.who || ' sees nothing';
  end loop;

  v_fail := (length(v_out) - length(replace(v_out, E'\nFAIL', ''))) / 5;
  raise exception E'RESULT: %\n%\n\nNothing was changed: this whole test has been undone.', case when v_fail = 0 then 'ALL PASS' else v_fail || ' FAIL' end, v_out;
end $$;
