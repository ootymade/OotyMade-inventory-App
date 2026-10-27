-- STAGE A, BLOCK 4 of 4 — VERIFICATION. Run after Stage A blocks 1-3.
-- Replaces the old verify blocks 2, 3, 5 and 7. Paste this whole file
-- into its own SQL Editor tab and click Run.
--
-- HOW TO READ THE RESULT: the SQL Editor shows a red error box whose
-- text is the report. That is on purpose: the whole test runs inside one
-- DO block that ends with RAISE EXCEPTION, so the result always shows and
-- Postgres rolls back EVERYTHING the test did (the test notices, notes
-- and "seen" rows are never kept). It is not a failure by itself.
--
-- The first line says "RESULT: ALL PASS" or "RESULT: n FAIL". Every line
-- starting with FAIL needs a look — send me that line.
--
-- It checks, in this order: the tables/functions/grants/realtime exist
-- as designed; the access-control pack is in place (membership-gated
-- shopify_orders_view); then role simulations — an admin, a staff
-- member and a stranger (a random id with no team_members row) — picked
-- from team_members, nothing hard-coded.
do $$
declare
  v_out text := '';
  v_fail int;
  v_admin uuid;
  v_staff uuid;
  v_stranger uuid := '11111111-2222-3333-4444-555555555555';
  v_n bigint;
  v_nid uuid;
  v_onid uuid;
  v_col text;
  v_oid uuid;
  v_t text;
  v_f text;
  v_ok boolean;
  v_body text;
begin
  select id into v_admin from team_members where role = 'admin' order by created_at limit 1;
  select id into v_staff from team_members where role = 'staff' order by created_at limit 1;
  if v_admin is null or v_staff is null then
    raise exception 'VERIFY CANNOT RUN: needs at least one admin and one staff row in team_members (admin=%, staff=%).', v_admin, v_staff;
  end if;

  begin
  -- ---- 1. structure (read as the owner) ----
  foreach v_t in array array['team_notices','team_notice_seen','order_notes'] loop
    v_out := v_out || E'\n' || (case when to_regclass('public.' || v_t) is not null then 'PASS  ' else 'FAIL  ' end
      || 'T_table_exists_' || v_t);
    v_out := v_out || E'\n' || (case when (select relrowsecurity from pg_class where oid = to_regclass('public.' || v_t)) then 'PASS  ' else 'FAIL  ' end
      || 'T_rls_enabled_' || v_t);
    v_out := v_out || E'\n' || (case when not has_table_privilege('anon', 'public.' || v_t, 'SELECT')
                             and not has_table_privilege('anon', 'public.' || v_t, 'INSERT')
                             and not has_table_privilege('public', 'public.' || v_t, 'SELECT') then 'PASS  ' else 'FAIL  ' end
      || 'T_anon_and_public_have_nothing_on_' || v_t);
    v_out := v_out || E'\n' || (case when has_table_privilege('authenticated', 'public.' || v_t, 'SELECT')
                             and has_table_privilege('authenticated', 'public.' || v_t, 'INSERT') then 'PASS  ' else 'FAIL  ' end
      || 'T_authenticated_can_select_and_insert_' || v_t);
    v_out := v_out || E'\n' || (case when not has_table_privilege('authenticated', 'public.' || v_t, 'UPDATE')
                             and not has_table_privilege('authenticated', 'public.' || v_t, 'DELETE') then 'PASS  ' else 'FAIL  ' end
      || 'T_authenticated_has_no_update_or_delete_on_' || v_t);
  end loop;

  foreach v_f in array array['set_notice_pinned(uuid, boolean)', 'edit_notice(uuid, text)', 'hide_notice(uuid, text)',
                             'unhide_notice(uuid)', 'hide_order_note(uuid, text)', 'unhide_order_note(uuid)'] loop
    if to_regprocedure('public.' || v_f) is null then
      v_out := v_out || E'\n' || ('FAIL  F_function_exists_' || v_f);
    else
      v_out := v_out || E'\n' || (case when not has_function_privilege('anon', to_regprocedure('public.' || v_f), 'EXECUTE')
                               and not has_function_privilege('public', to_regprocedure('public.' || v_f), 'EXECUTE')
                               and has_function_privilege('authenticated', to_regprocedure('public.' || v_f), 'EXECUTE')
                         then 'PASS  ' else 'FAIL  ' end
        || 'F_grants_only_authenticated_can_execute_' || v_f);
    end if;
  end loop;

  select count(*) into v_n from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename in ('team_notices', 'team_notice_seen', 'order_notes');
  v_out := v_out || E'\n' || (case when v_n = 3 then 'PASS  ' else 'FAIL  ' end || format('R_realtime_publication_has_all_3_tables — %s of 3', v_n));

  -- ---- 2. access-control pack is in place (Stage A relies on it) ----
  v_out := v_out || E'\n' || (case when to_regprocedure('public.is_team_member(uuid)') is not null then 'PASS  ' else 'FAIL  ' end
    || 'P_is_team_member_exists');
  v_out := v_out || E'\n' || (case when pg_get_viewdef('public.shopify_orders_view'::regclass) not ilike '%left join%' then 'PASS  ' else 'FAIL  ' end
    || 'P_shopify_orders_view_is_membership_gated');

  -- a parent row for order_notes: a real Shopify order, else a real invoice
  select id into v_oid from shopify_orders order by shopify_created_at limit 1;
  v_col := 'shopify_order_id';
  if v_oid is null then
    select id into v_oid from invoices order by created_at limit 1;
    v_col := 'invoice_id';
  end if;

  -- ================= ADMIN =================
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

  insert into team_notices (body, created_by) values ('verify: test notice (rolled back)', v_admin) returning id into v_nid;
  v_out := v_out || E'\n' || 'PASS  A_admin_posts_notice';

  begin
    insert into team_notices (body, created_by) values ('verify: spoofed author', v_staff);
    v_out := v_out || E'\n' || 'FAIL  A_admin_cannot_post_as_someone_else — insert succeeded (BAD)';
  exception when others then
    v_out := v_out || E'\n' || 'PASS  A_admin_cannot_post_as_someone_else — blocked';
  end;

  perform set_notice_pinned(v_nid, true);
  select pinned and pinned_by = v_admin into v_ok from team_notices where id = v_nid;
  v_out := v_out || E'\n' || (case when v_ok then 'PASS  ' else 'FAIL  ' end || 'A_admin_pins_notice');

  perform edit_notice(v_nid, 'verify: edited body (rolled back)');
  select body into v_body from team_notices where id = v_nid;
  v_out := v_out || E'\n' || (case when v_body = 'verify: edited body (rolled back)' then 'PASS  ' else 'FAIL  ' end || 'A_admin_edits_notice');

  begin
    perform hide_notice(v_nid, '   ');
    v_out := v_out || E'\n' || 'FAIL  A_hide_notice_requires_reason — succeeded without a reason (BAD)';
  exception when others then
    v_out := v_out || E'\n' || 'PASS  A_hide_notice_requires_reason — blocked';
  end;

  perform hide_notice(v_nid, 'verify: hide test');
  select count(*) into v_n from team_notices where id = v_nid;
  v_out := v_out || E'\n' || (case when v_n = 1 then 'PASS  ' else 'FAIL  ' end || 'A_admin_still_sees_hidden_notice');

  -- ================= STAFF =================
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);

  select count(*) into v_n from team_notices where id = v_nid;
  v_out := v_out || E'\n' || (case when v_n = 0 then 'PASS  ' else 'FAIL  ' end || format('S_staff_cannot_see_hidden_notice — sees %s (must be 0)', v_n));

  -- admin unhides, then staff can see it
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform unhide_notice(v_nid);
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  select count(*) into v_n from team_notices where id = v_nid;
  v_out := v_out || E'\n' || (case when v_n = 1 then 'PASS  ' else 'FAIL  ' end || 'S_staff_sees_unhidden_notice');

  begin
    insert into team_notices (body, created_by) values ('verify: staff post', v_staff);
    v_out := v_out || E'\n' || 'FAIL  S_staff_cannot_post_notice — insert succeeded (BAD)';
  exception when others then
    v_out := v_out || E'\n' || 'PASS  S_staff_cannot_post_notice — blocked';
  end;

  foreach v_f in array array['pin', 'edit', 'hide', 'unhide'] loop
    begin
      if v_f = 'pin' then perform set_notice_pinned(v_nid, false);
      elsif v_f = 'edit' then perform edit_notice(v_nid, 'verify: staff edit');
      elsif v_f = 'hide' then perform hide_notice(v_nid, 'verify: staff hide');
      else perform unhide_notice(v_nid);
      end if;
      v_out := v_out || E'\n' || ('FAIL  S_staff_cannot_' || v_f || '_notice — succeeded (BAD)');
    exception when others then
      v_out := v_out || E'\n' || (case when sqlerrm like '%Admin only%' then 'PASS  ' else 'FAIL  ' end
        || 'S_staff_cannot_' || v_f || '_notice — blocked: ' || sqlerrm);
    end;
  end loop;

  begin
    update team_notices set body = 'verify: direct update by staff' where id = v_nid;
    get diagnostics v_n = row_count;
    v_out := v_out || E'\n' || (case when v_n = 0 then 'PASS  ' else 'FAIL  ' end || format('S_staff_direct_update_notice — %s rows changed (must be 0)', v_n));
  exception when others then
    v_out := v_out || E'\n' || 'PASS  S_staff_direct_update_notice — blocked (no UPDATE grant)';
  end;

  begin
    insert into team_notice_seen (notice_id, team_member_id) values (v_nid, v_staff);
    v_out := v_out || E'\n' || 'PASS  S_staff_marks_own_seen';
  exception when others then
    v_out := v_out || E'\n' || ('FAIL  S_staff_marks_own_seen — ' || sqlerrm);
  end;

  begin
    insert into team_notice_seen (notice_id, team_member_id) values (v_nid, v_admin);
    v_out := v_out || E'\n' || 'FAIL  S_staff_cannot_mark_seen_for_someone_else — insert succeeded (BAD)';
  exception when others then
    v_out := v_out || E'\n' || 'PASS  S_staff_cannot_mark_seen_for_someone_else — blocked';
  end;

  -- order notes
  if v_oid is null then
    v_out := v_out || E'\n' || 'SKIP  O_order_note_tests — no Shopify order or invoice rows to attach a note to';
  else
    execute format('insert into order_notes (body, created_by, %I) values ($1, $2, $3) returning id', v_col)
      into v_onid using 'verify: staff note (rolled back)', v_staff, v_oid;
    v_out := v_out || E'\n' || 'PASS  O_staff_adds_order_note';

    begin
      execute format('insert into order_notes (body, created_by, %I) values ($1, $2, $3)', v_col)
        using 'verify: spoofed note author', v_admin, v_oid;
      v_out := v_out || E'\n' || 'FAIL  O_staff_cannot_add_note_as_someone_else — insert succeeded (BAD)';
    exception when others then
      v_out := v_out || E'\n' || 'PASS  O_staff_cannot_add_note_as_someone_else — blocked';
    end;

    begin
      perform hide_order_note(v_onid, 'verify: staff hide');
      v_out := v_out || E'\n' || 'FAIL  O_staff_cannot_hide_order_note — succeeded (BAD)';
    exception when others then
      v_out := v_out || E'\n' || (case when sqlerrm like '%Admin only%' then 'PASS  ' else 'FAIL  ' end
        || 'O_staff_cannot_hide_order_note — blocked: ' || sqlerrm);
    end;

    perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    perform hide_order_note(v_onid, 'verify: admin hide');
    select count(*) into v_n from order_notes where id = v_onid;
    v_out := v_out || E'\n' || (case when v_n = 1 then 'PASS  ' else 'FAIL  ' end || 'O_admin_hides_and_still_sees_order_note');
    perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
    select count(*) into v_n from order_notes where id = v_onid;
    v_out := v_out || E'\n' || (case when v_n = 0 then 'PASS  ' else 'FAIL  ' end || format('O_staff_cannot_see_hidden_order_note — sees %s (must be 0)', v_n));
  end if;

  -- ================= STRANGER =================
  perform set_config('request.jwt.claims', json_build_object('sub', v_stranger, 'role', 'authenticated')::text, true);

  foreach v_t in array array['team_notices','team_notice_seen','order_notes'] loop
    execute format('select count(*) from public.%I', v_t) into v_n;
    v_out := v_out || E'\n' || (case when v_n = 0 then 'PASS  ' else 'FAIL  ' end
      || format('B_stranger_read_%s — sees %s (must be 0)', v_t, v_n));
  end loop;

  begin
    insert into team_notices (body, created_by) values ('verify: stranger post', v_stranger);
    v_out := v_out || E'\n' || 'FAIL  B_stranger_cannot_post_notice — insert succeeded (BAD)';
  exception when others then
    v_out := v_out || E'\n' || 'PASS  B_stranger_cannot_post_notice — blocked';
  end;

  begin
    insert into team_notice_seen (notice_id, team_member_id) values (v_nid, v_stranger);
    v_out := v_out || E'\n' || 'FAIL  B_stranger_cannot_mark_seen — insert succeeded (BAD)';
  exception when others then
    v_out := v_out || E'\n' || 'PASS  B_stranger_cannot_mark_seen — blocked';
  end;

  if v_oid is not null then
    begin
      execute format('insert into order_notes (body, created_by, %I) values ($1, $2, $3)', v_col)
        using 'verify: stranger note', v_stranger, v_oid;
      v_out := v_out || E'\n' || 'FAIL  B_stranger_cannot_add_order_note — insert succeeded (BAD)';
    exception when others then
      v_out := v_out || E'\n' || 'PASS  B_stranger_cannot_add_order_note — blocked';
    end;
  end if;

  begin
    perform set_notice_pinned(v_nid, true);
    v_out := v_out || E'\n' || 'FAIL  B_stranger_cannot_pin_notice — succeeded (BAD)';
  exception when others then
    v_out := v_out || E'\n' || (case when sqlerrm like '%Admin only%' then 'PASS  ' else 'FAIL  ' end
      || 'B_stranger_cannot_pin_notice — blocked: ' || sqlerrm);
  end;

  exception when others then
    -- a crash must still produce a report (with everything checked so far)
    v_out := v_out || E'\n' || ('FAIL  VERIFY_CRASHED — stopped here: ' || sqlerrm);
  end;

  -- ---- summary: always shown, always rolls everything back ----
  execute 'reset role';
  select count(*) into v_fail from unnest(string_to_array(v_out, E'\n')) l where l like 'FAIL%';
  raise exception E'TEAM BOARD STAGE A VERIFY (everything rolled back)\nRESULT: %\n%',
    case when v_fail = 0 then 'ALL PASS' else v_fail || ' FAIL' end,
    v_out;
end $$;
