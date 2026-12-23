-- PHASE 0, BLOCK 2 — READ-ONLY VERIFY. Run after block 1.
-- The red error box IS the report (that is how the SQL Editor is made to
-- show it). Look for RESULT: ALL PASS.
do $$
declare
  v_out text := '';
  v_fail int;
  v_n bigint;
begin
  select count(*) into v_n from public.shopify_orders
    where order_number ~ '^#\d+$' and substr(order_number, 2)::int < 16600;
  v_out := v_out || E'\n' || case when v_n = 0 then 'PASS  ' else 'FAIL  ' end || format('no orders below #16600 remain (%s)', v_n);

  select count(*) into v_n from public.shopify_orders where order_number = '#16600';
  v_out := v_out || E'\n' || case when v_n = 1 then 'PASS  ' else 'FAIL  ' end || 'order #16600 itself is still there';

  select count(*) into v_n from public.shopify_order_items i
    where not exists (select 1 from public.shopify_orders o where o.id = i.order_id);
  v_out := v_out || E'\n' || case when v_n = 0 then 'PASS  ' else 'FAIL  ' end || format('no line items without an order (%s)', v_n);

  select count(*) into v_n from public.couriers where name = 'Admin Test Courier';
  v_out := v_out || E'\n' || case when v_n = 0 then 'PASS  ' else 'FAIL  ' end || 'test courier gone';

  select count(*) into v_n from public.shipments
    where id in ('746bdd4b-3b7d-44e6-9e2d-247ca52b1dd5', 'fb0a4233-e306-4d47-8524-f048be66bc74');
  v_out := v_out || E'\n' || case when v_n = 0 then 'PASS  ' else 'FAIL  ' end || 'test shipments gone';

  v_out := v_out || E'\n' || case when to_regclass('public._ddl_probe') is null then 'PASS  ' else 'FAIL  ' end || '_ddl_probe gone';

  if to_regclass('app_backup.shopify_orders') is null then
    v_out := v_out || E'\nFAIL  backup tables are missing (was block 1 run?)';
  else
    execute 'select count(*) from app_backup.shopify_orders' into v_n;
    v_out := v_out || E'\n' || case when v_n = 84 then 'PASS  ' else 'FAIL  ' end || format('backup holds the 84 orders (%s)', v_n);
    v_out := v_out || E'\n' || case when not has_schema_privilege('anon', 'app_backup', 'USAGE')
      and not has_schema_privilege('authenticated', 'app_backup', 'USAGE') then 'PASS  ' else 'FAIL  ' end || 'app users cannot reach the backup';
  end if;

  select count(*) into v_fail from unnest(string_to_array(v_out, E'\n')) l where l like 'FAIL%';
  raise exception E'PHASE 0 VERIFY (read-only)\nRESULT: %\n%', case when v_fail = 0 then 'ALL PASS' else v_fail || ' FAIL' end, v_out;
end $$;
