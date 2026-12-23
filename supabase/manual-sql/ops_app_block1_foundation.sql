-- OPERATIONS APP, BLOCK 1 of 4 — roles, settings, audit log, notifications.
-- Paste into its own SQL Editor tab and Run.
--
-- SAFE TO RUN FIRST, before the access-control pack: it takes nothing away
-- from anyone. Admin-made password reset links need this block.
--
-- Roles: owner, admin, manager, operations, sales (new column access_role).
-- The old role column (admin/staff) is kept and filled in automatically, so
-- everything that already checks it, and older installed copies of the app,
-- keep working. Starting roles: title "Director" becomes owner, other admins
-- stay admin, staff become operations. Change them later in the app (Users).
begin;

do $$ begin
  if to_regclass('public.audit_log') is not null then
    raise exception 'STOP: block 1 has already been run. Nothing changed.';
  end if;
  if not exists (select 1 from team_members where title = 'Director' and role = 'admin') then
    raise exception 'STOP: no admin with the title Director was found, so nobody would become owner. Nothing changed.';
  end if;
end $$;

alter table team_members add column access_role text;
alter table team_members add column active boolean not null default true;
update team_members set access_role = case
  when role = 'admin' and title = 'Director' then 'owner'
  when role = 'admin' then 'admin' else 'operations' end;
alter table team_members alter column access_role set not null;
alter table team_members add constraint team_members_access_role_check
  check (access_role in ('owner','admin','manager','operations','sales'));

create function _sync_member_role() returns trigger language plpgsql set search_path = public as $$
begin
  if new.access_role is null then
    new.access_role := case when new.role = 'admin' then 'admin' else 'operations' end;
  end if;
  new.role := case when new.active and new.access_role in ('owner','admin') then 'admin' else 'staff' end;
  return new;
end $$;
create trigger sync_member_role before insert or update on team_members
  for each row execute function _sync_member_role();

create table app_settings (
  id boolean primary key default true check (id),
  admins_see_cost boolean not null default false,
  block_uncaptured boolean not null default false,
  large_adjust_qty numeric not null default 25 check (large_adjust_qty > 0),
  count_variance_limit numeric not null default 5 check (count_variance_limit >= 0),
  stale_days integer not null default 5 check (stale_days between 1 and 60),
  expiry_alert_days integer not null default 30 check (expiry_alert_days between 1 and 365),
  followup_rules_on boolean not null default false,
  followup_delivered_days integer not null default 3 check (followup_delivered_days between 0 and 60),
  no_answer_limit integer not null default 3 check (no_answer_limit between 1 and 10),
  updated_at timestamptz not null default now()
);
insert into app_settings default values;

create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,
  actor_name text not null default '',
  action text not null,
  entity text not null default '',
  entity_id text,
  detail jsonb not null default '{}'
);
create index audit_log_at_idx on audit_log (at desc);

create function _audit_is_append_only() returns trigger language plpgsql as $$
begin raise exception 'The audit log cannot be changed'; end $$;
create trigger audit_no_change before update or delete on audit_log for each row execute function _audit_is_append_only();
create trigger audit_no_truncate before truncate on audit_log for each statement execute function _audit_is_append_only();

create table notifications (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references team_members(id) on delete cascade,
  title text not null,
  body text not null default '',
  link text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_member_idx on notifications (member_id, created_at desc);

-- The signed-in person's role, or null if they are not an active member.
create function my_role() returns text language sql stable security definer set search_path = public as $$
  select access_role from team_members where id = auth.uid() and active
$$;

-- The permission matrix. src/lib/permissions.js mirrors it for the screens.
create function perm_roles(p text) returns text[] language sql immutable set search_path = public as $$
  select case p
    when 'orders.view'       then '{owner,admin,manager,operations,sales}'
    when 'orders.pack'       then '{owner,admin,manager,operations}'
    when 'orders.manage'     then '{owner,admin,manager}'
    when 'orders.value'      then '{owner,admin,manager}'
    when 'customers.view'    then '{owner,admin,manager,sales}'
    when 'customers.all'     then '{owner,admin,manager}'
    when 'returns.handle'    then '{owner,admin,manager,operations}'
    when 'approvals.decide'  then '{owner,admin,manager}'
    when 'approvals.admin'   then '{owner,admin}'
    when 'stock.view'        then '{owner,admin,manager,operations,sales}'
    when 'stock.change'      then '{owner,admin,operations}'
    when 'stock.request'     then '{owner,admin,manager,operations}'
    when 'products.edit'     then '{owner,admin,operations}'
    when 'purchasing.view'   then '{owner,admin,manager,operations}'
    when 'purchasing.edit'   then '{owner,admin}'
    when 'invoices.draft'    then '{owner,admin,manager,sales}'
    when 'invoices.confirm'  then '{owner,admin,manager}'
    when 'counts.edit'       then '{owner,admin,manager,operations}'
    when 'reports.view'      then '{owner,admin,manager}'
    when 'users.manage'      then '{owner,admin}'
    when 'audit.view'        then '{owner,admin}'
    when 'settings.edit'     then '{owner,admin}'
    else '{}' end::text[]
$$;

create function can(p text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(case
    when p = 'cost.view' then my_role() = 'owner' or (my_role() = 'admin' and (select admins_see_cost from app_settings))
    else my_role() = any (perm_roles(p)) end, false)
$$;

create function _need(p text) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not can(p) then raise exception 'You do not have permission to do this' using errcode = '42501'; end if;
end $$;

create function _my_name() returns text language sql stable security definer set search_path = public as $$
  select coalesce((select name from team_members where id = auth.uid()), '')
$$;

create function _audit(p_action text, p_entity text, p_id text, p_detail jsonb default '{}') returns void
language sql security definer set search_path = public as $$
  insert into audit_log (actor, actor_name, action, entity, entity_id, detail)
  values (auth.uid(), coalesce(nullif(_my_name(), ''), 'System'), p_action, p_entity, p_id, coalesce(p_detail, '{}'))
$$;

create function _notify(p_perm text, p_title text, p_body text, p_link text) returns void
language sql security definer set search_path = public as $$
  insert into notifications (member_id, title, body, link)
  select id, p_title, coalesce(p_body, ''), coalesce(p_link, '') from team_members
  where active and access_role = any (perm_roles(p_perm)) and id is distinct from auth.uid()
$$;

create function set_member_role(p_member uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare v_old text;
begin
  perform _need('users.manage');
  select access_role into v_old from team_members where id = p_member for update;
  if not found then raise exception 'Person not found'; end if;
  if (v_old = 'owner' or p_role = 'owner') and my_role() <> 'owner' then
    raise exception 'Only an owner can change an owner';
  end if;
  if v_old = 'owner' and p_role <> 'owner' and (select count(*) from team_members where access_role = 'owner' and active) < 2 then
    raise exception 'There must always be at least one owner';
  end if;
  update team_members set access_role = p_role where id = p_member;
  perform _audit('user.role_changed', 'team_members', p_member::text, jsonb_build_object('from', v_old, 'to', p_role));
end $$;

create function log_password_change(p_how text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  perform _audit('password.changed', 'team_members', auth.uid()::text,
    jsonb_build_object('how', case when p_how = 'reset link' then 'reset link' else 'change password' end));
  insert into notifications (member_id, title, body) select id, 'Your password was changed',
    'If this was not you, tell an owner or admin straight away.' from team_members where id = auth.uid();
end $$;

create function update_app_settings(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _need('settings.edit');
  if p ? 'admins_see_cost' and my_role() <> 'owner' then
    raise exception 'Only an owner can change who sees cost';
  end if;
  update app_settings set
    admins_see_cost = coalesce((p->>'admins_see_cost')::boolean, admins_see_cost),
    block_uncaptured = coalesce((p->>'block_uncaptured')::boolean, block_uncaptured),
    large_adjust_qty = coalesce((p->>'large_adjust_qty')::numeric, large_adjust_qty),
    count_variance_limit = coalesce((p->>'count_variance_limit')::numeric, count_variance_limit),
    stale_days = coalesce((p->>'stale_days')::int, stale_days),
    expiry_alert_days = coalesce((p->>'expiry_alert_days')::int, expiry_alert_days),
    followup_rules_on = coalesce((p->>'followup_rules_on')::boolean, followup_rules_on),
    followup_delivered_days = coalesce((p->>'followup_delivered_days')::int, followup_delivered_days),
    no_answer_limit = coalesce((p->>'no_answer_limit')::int, no_answer_limit),
    updated_at = now();
  perform _audit('settings.changed', 'app_settings', '1', p);
end $$;

create function mark_notifications_read() returns void
language sql security definer set search_path = public as $$
  update notifications set read_at = now() where member_id = auth.uid() and read_at is null
$$;

create function log_export(p_what text, p_rows integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _need('audit.view');
  perform _audit('data.exported', p_what, null, jsonb_build_object('rows', p_rows));
end $$;

alter table app_settings enable row level security;
alter table audit_log enable row level security;
alter table notifications enable row level security;
revoke all on app_settings, audit_log, notifications from public, anon, authenticated;
grant select on app_settings, audit_log, notifications to authenticated;
create policy "members read" on app_settings for select to authenticated using ((select my_role()) is not null);
create policy "owners and admins read" on audit_log for select to authenticated using ((select can('audit.view')));
create policy "own notifications" on notifications for select to authenticated using (member_id = (select auth.uid()) and (select my_role()) is not null);

-- Names starting with _ are internal and cannot be called from the app.
create function _lock_functions() returns void language plpgsql set search_path = public as $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.proname like '\_%' then execute format('revoke all on function %s from authenticated', f.sig); end if;
  end loop;
end $$;
select _lock_functions();
grant execute on function my_role(), perm_roles(text), can(text), set_member_role(uuid, text), log_password_change(text),
  update_app_settings(jsonb), mark_notifications_read(), log_export(text, integer) to authenticated;

alter publication supabase_realtime add table notifications;

commit;
select 'OPS BLOCK 1 APPLIED' as status, access_role, count(*) from team_members group by access_role;
