# Phase 0 runbook

Steps for an owner to do by hand. Nothing here runs by itself. Stop at the first
step that does not show what is described.

| Part | What | When |
|---|---|---|
| A | CSV exports | Now, and again before every later database change |
| B | Remove old test data | After A |
| C | Everyone signs in with their own account | After the Phase 1 sign-in screens are live |
| D | Access-control pack, then Team Board | Only after C |
| E | Email for reset links | Any time; not needed for admin-made links |

## A. CSV exports

The app's own **Export data** button is not a full backup. It leaves out orders,
invoices, customers and daily counts, and the API returns at most 1,000 rows per
request by default, so older stock movements are dropped. Use this instead:

1. SQL Editor: run `supabase/manual-sql/phase0_block0_row_counts.sql`. Keep the result.
2. Table Editor: open each table marked **YES** and export the whole table as CSV
   (all rows, not the current page).
3. Check each file has as many data rows as the count. A cell can contain line
   breaks, so count rows in a spreadsheet, not lines in a text editor.
4. Store the files somewhere private. They contain customer details. Never put
   them in this repository, which is public.
5. Never export `shopify_token_cache`. It holds a live access key.

## B. Remove old test data

| # | File | You should see |
|---|---|---|
| 1 | `phase0_block1_cleanup.sql` | `PHASE 0 BLOCK 1 APPLIED`, 84 orders removed |
| 2 | `phase0_block2_verify.sql` | Red box with `RESULT: ALL PASS` |

It removes orders numbered below #16600, two test shipments, one test courier and
a leftover test table. A copy goes to a private `app_backup` schema first. If the
data differs from the audit, it stops and changes nothing.

Undo: `phase0_ROLLBACK_cleanup.sql`.

## C. Everyone signs in with their own account

Part D cuts off any login without a team member record, including the shared one.
Check before D: run `schema_access_control_fix_block0_precheck.sql`. It must end
with `OK: every team member has signed in`. If it ends with `STOP`, do not continue.

## D. Access-control pack and Team Board

Follow the paste order in the [README](../README.md#applying-the-access-control-pack-and-team-board-paste-checklist).

## E. Email for reset links (custom SMTP)

Self-service "Forgot password" emails only reach people whose login email is a real
mailbox. Admin-made reset links do not need any of this.

1. Choose a transactional email service and a sender address on ootymade.com.
2. In that service, verify the domain by adding the DNS records it gives you (SPF
   and DKIM, and DMARC if you have none). Do not remove the existing mail records.
3. In that service, turn **off** link tracking. It breaks reset links.
4. Supabase dashboard, Authentication, SMTP settings: turn on custom SMTP and enter
   the host, port, username, password and sender. Type the password only there.
5. Authentication, URL configuration: set the Site URL to
   `https://ootymade.github.io/OotyMade-inventory-App/` and add the same address
   to the redirect list.
6. Authentication, email provider settings: set the minimum password length to 10 and the
   email link expiry to 3600 seconds or less. Confirm new sign-ups are off.
7. Send one test to a real mailbox, and check the spam folder.

Leaked-password protection needs the Supabase Pro plan, so it is not available on
the current plan.
