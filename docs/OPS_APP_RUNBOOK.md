# Operations app: going live

The web app deploys by itself when `main` changes. The database and the reset-link
function do not. Until the steps below are done the app keeps working as before,
and the new screens say "Not set up yet".

Stop at the first step that does not show what is described.

## 1. Order of work

| # | Step | You should see |
|---|---|---|
| 1 | CSV exports and test-data cleanup: `docs/PHASE0_RUNBOOK.md`, parts A and B | `RESULT: ALL PASS` |
| 2 | `ops_app_block1_foundation.sql` | `OPS BLOCK 1 APPLIED` and a count of people per role |
| 3 | Deploy the `create-reset-link` function (section 2) | Users screen can create a link |
| 4 | Create a reset link for each person and send it to them privately | Each person signs in with their own account |
| 5 | Access-control pack, then Team Board Stage A: README, "Paste order" | `RESULT: ALL PASS` twice |
| 6 | `ops_app_block2_access.sql` | `OPS BLOCK 2 APPLIED` |
| 7 | `ops_app_block3_workflows.sql`, straight after block 2 | `OPS BLOCK 3 APPLIED` |
| 8 | `ops_app_block4_verify.sql` | Red box with `RESULT: ALL PASS` |
| 9 | In the app: Users (roles), Companies (GSTIN, invoice prefix), Rules | |

Do not start step 5 until **everyone** has signed in with their own account. It
cuts off the shared login. Do steps 6 to 8 in one sitting, outside packing hours:
between blocks 2 and 3 people have the new access limits but not the new screens.

Block 1 makes admins with the title Director owners, other admins Admin, and
everyone else Operations. Change this in the Users screen.

Block 2 moves cost prices out of `products` and purchase orders into their own
tables, readable only by people allowed to see cost.

Direct invoices cannot be confirmed after block 2 until the company has an invoice
prefix. Check with your accountant that the new numbers do not clash with ones
already issued.

## 2. The `create-reset-link` function

- Deploy with JWT verification **on**. Never deploy it with `--no-verify-jwt`.
- Set the function secret `APP_URL` to the address of the app, ending in `/`.
- Only owners and admins can use it. An admin cannot make a link for an owner.
- Each link is written to the audit log (not the link itself) and works once.
- The link sets a new password. Send it only to that person.

## 3. Supabase dashboard settings (Authentication)

- Sign-ups: off. Minimum password length: 10.
- URL configuration: add the app address followed by `reset-password` to the redirect list.
- Email link expiry: 3600 seconds or less.
- Forgotten-password emails need your own SMTP. Without it, use reset links.
- Switch on the "password changed" email if it is offered.

## 4. What stays off

- Shopify write-back, and stock deduction from Shopify orders.
- Automatic messages to customers. WhatsApp opens with the text ready; a person presses send.
- The daily follow-up check, until someone switches it on under Rules. Preview it
  first. Every run is logged there, and a failed run alerts owners and admins.
- "Stop packing until the payment is captured". Off, the packer sees a warning instead.

## 5. Undo

- Database: `ops_app_ROLLBACK.sql`. It removes the new tables **and what was
  recorded in them** (returns, counts, batches, follow-ups, audit log), so export
  those first. Cost prices are put back. Run it before
  `ROLLBACK_access_control_and_team_board.sql`, never after.
- App: revert the commit on `main`; the previous version deploys again.
