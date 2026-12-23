-- BLOCK 0 of 4 — READ-ONLY PRE-CHECK. Run this BEFORE block 1.
-- Paste this whole file into its own SQL Editor tab and click Run.
--
-- What it does: lists every sign-in account (auth.users) and says
-- whether it has a team_members row. Blocks 1-3 make every table,
-- view and stock function require a team_members row, so every account
-- marked "WILL LOSE ACCESS" below is locked out of the app the moment
-- block 1 is applied. Nothing is changed or written by this file.
--
-- HOW TO READ THE RESULT: the SQL Editor shows a red error box whose text
-- is the report. That is on purpose (it is how every verify file in this
-- folder makes sure the result is always shown). It is not a failure.
--
-- Expected today: the 6 real team members as "keeps access" and the
-- shared team@ account as "WILL LOSE ACCESS" (it is being retired).
-- Anything else under "WILL LOSE ACCESS" — stop and check it first.
-- Also stop if the report ends with "STOP: n team member(s) ... NEVER
-- signed in": those people may be working through the shared login.
do $$
declare
  r record;
  v_out text := '';
  v_keep int := 0;
  v_lose int := 0;
  v_never int := 0;
begin
  for r in
    select u.email,
           u.last_sign_in_at,
           u.created_at,
           tm.id is not null as is_member,
           tm.role as access_level
    from auth.users u
    left join public.team_members tm on tm.id = u.id
    order by (tm.id is null) desc, u.last_sign_in_at desc nulls last
  loop
    if r.is_member then
      v_keep := v_keep + 1;
      if r.last_sign_in_at is null then v_never := v_never + 1; end if;
      v_out := v_out || format(E'\n  keeps access      | %-35s | %-5s | last sign-in: %s',
        coalesce(r.email, '(no email)'), r.access_level,
        coalesce(to_char(r.last_sign_in_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI "IST"'), 'never'));
    else
      v_lose := v_lose + 1;
      v_out := v_out || format(E'\n  WILL LOSE ACCESS  | %-35s | ----- | last sign-in: %s',
        coalesce(r.email, '(no email)'),
        coalesce(to_char(r.last_sign_in_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI "IST"'), 'never'));
    end if;
  end loop;

  -- A team_members row can't exist without its auth user (FK), so there is
  -- no "orphan member" case to report.
  raise exception E'ACCESS-CONTROL PRE-CHECK (read-only, nothing was changed)\n% account(s) keep access, % account(s) WILL LOSE ACCESS when block 1 is applied.\n%\n\n%\n\nIf the "WILL LOSE ACCESS" list is only the accounts you meant to retire, continue with block 1.',
    v_keep, v_lose, v_out,
    case when v_never > 0
      then format('STOP: %s team member(s) above have NEVER signed in with their own account. If they work through the shared login today, block 1 stops their work. Get each of them signed in first.', v_never)
      else 'OK: every team member has signed in with their own account at least once.' end;
end $$;
