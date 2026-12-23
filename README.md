# Ooty Inventory

A mobile-first inventory management PWA for a small (~6 person) team, with a
shared live backend so every phone sees the same data.

## Stack

- **React + Vite**, Tailwind CSS v4 (mobile-first, large tap targets)
- **Supabase**: Postgres + Auth + Row Level Security + Realtime, wrapped
  behind a single data-access module (`src/db/storage.js`) so no screen
  talks to Supabase directly. A few server-side Edge Functions (see below)
  handle the Shopify integration.
- **PWA**: manifest + service worker (via `vite-plugin-pwa`) for offline use
  and "Add to Home Screen"
- **Scanning**: [html5-qrcode](https://github.com/mebjas/html5-qrcode) for
  camera barcode/QR scanning, [qrcode.react](https://github.com/zpao/qrcode.react)
  to generate/print per-product QR labels

## Getting started

```bash
npm install
npm run dev      # local dev server
npm run build    # production build to dist/
npm run preview  # serve the production build locally
```

Open the dev/preview URL on your phone (same Wi-Fi) to test on a real device,
or use Chrome DevTools' device toolbar for a quick mobile preview. The app
needs a real Supabase project (see `src/db/supabaseClient.js`) — there's no
offline/local-only mode anymore.

## Sign-in and roles

Each person signs in with their own login name or email. There is no shared
login. The role on their `team_members` row (Owner, Admin, Manager, Operations,
Sales and office) decides which menus and screens they get. The database enforces
the same rules; `src/lib/permissions.js` only mirrors them for the menus. Before
the operations SQL is applied, the app falls back to the older admin/staff split.

Owners and admins manage people in the Users screen and can create a one-time
reset link there. To set up a live project, follow
[docs/OPS_APP_RUNBOOK.md](docs/OPS_APP_RUNBOOK.md).

## Project layout

```
src/
  db/
    supabaseClient.js  Supabase client setup
    storage.js         Products, stock, orders, purchasing
    ops.js             Packing, returns, approvals, reports and the rest
  context/             Auth + team-member (current user) + toast providers
  components/          Shared UI primitives (ui.jsx) + icons + menus (Shell.jsx)
  screens/             One folder per feature area (products, stock,
                       orders, shopify, tracking, po, suppliers, settings);
                       ops/ holds the operations screens
supabase/
  schema.sql           Baseline schema reference (not auto-synced — see
                       manual-sql/ below for what's actually been applied)
  manual-sql/          Hand-run SQL changes against the live project,
                       numbered/blocked for the Supabase SQL Editor — see
                       "Applying the access-control pack and Team Board"
                       below for the exact order
  functions/           Edge Functions (see below)
```

## Supabase Edge Functions

### How they're deployed

There is no `supabase/config.toml` in this repo and no CI workflow that deploys
functions (`.github/workflows/` only deploys the frontend to GitHub Pages).
Every function so far has been deployed directly via the Supabase MCP server's
`deploy_edge_function` tool during a Claude Code session — a direct call to
Supabase's Management API, not the `supabase` CLI.

This matters for `verify_jwt`: the CLI's `functions deploy` reads
`[functions.<slug>] verify_jwt = ...` from `config.toml`. The MCP tool does
not read that file at all — `verify_jwt` is a required parameter on the
deploy call itself, set explicitly every time a function is created or
redeployed. A `config.toml` would do nothing on this project's actual deploy
path and would risk looking authoritative while silently not being applied —
so the source of truth for intent lives here and in each function's own
header comment instead, and the MCP tool's `verify_jwt` parameter being
required (not optional, no implicit default relied on) is what makes "pass
it explicitly" enforced in practice: there's no way to call that tool without
stating true or false.

If deploys ever move to the CLI/CI, a `config.toml` should be introduced at
that point and this table kept in sync with it.

### Intended vs. live `verify_jwt`, per function

Live values below were read from the project on 2026-10-08 via
`list_edge_functions`.

| Function | Source in repo | Intended `verify_jwt` | Live `verify_jwt` | Match |
|---|---|---|---|---|
| `shopify-sync-orders` | `supabase/functions/shopify-sync-orders/` | `true` — requires a signed-in team member | `true` | ✅ |
| `shopify-webhook` | `supabase/functions/shopify-webhook/` | `false` — Shopify calls it with no Supabase session; HMAC signature is the only gate | `false` | ✅ |
| `shopify-payment-diagnostics` | `supabase/functions/shopify-payment-diagnostics/` | `true` — still actively called by the Shopify Orders screen's admin-only "Run payment diagnostics" button | `true` | ✅ |
| `cleanup-test-data` | `supabase/functions/cleanup-test-data/` | `true` — moot; the handler itself refuses every request (`410`) regardless of auth | `true` | ✅ |
| `create-reset-link` | `supabase/functions/create-reset-link/` | `true` — owner or admin only | not deployed yet | — |

The four deployed functions match. If you ever see a mismatch here, something was
redeployed without checking this table first — fix the deploy, then fix this
table.

### Functions that should not be in normal use

- **`cleanup-test-data`** — a one-off tool from Shopify-integration testing.
  Supabase's tools available in this session have no "delete function" call,
  so it can't be removed outright; its code has been replaced with a stub
  that returns `410 Gone` for every request. It is disabled in place, not
  gone — don't redeploy real logic to this slug.
- **`shopify-payment-diagnostics`** — built as a one-off, read-only
  investigation to settle what `payment_hold` should check. It is **not** an
  orphan today: it's still wired to a live admin-only button on the Shopify
  Orders screen (`runShopifyPaymentDiagnostics()` in `src/db/storage.js`).
  Don't disable it without first removing that button and its call site.

## Applying the access-control pack and Team Board (paste checklist)

> **Do not start this yet if anyone still works through the shared login.** Step 2
> below cuts that login off. First get every member signed in with their own
> account. The full order, including CSV exports and test-data cleanup, is in
> [docs/PHASE0_RUNBOOK.md](docs/PHASE0_RUNBOOK.md).

Nothing here is applied automatically — every file in `supabase/manual-sql/` is
pasted by hand into the Supabase **SQL Editor** (one file per tab, then Run).
Do the steps in this order and stop at the first one that does not show what
the table says. The pack comes first because Stage A depends on it (Stage A
block 1 refuses to run, and changes nothing, if the pack is missing).

**Reading verify results:** the three verify/pre-check files end in
`RAISE EXCEPTION` on purpose, so the SQL Editor always shows their report as a
red error box. That box is the result, not a failure — look for
`RESULT: ALL PASS`. Anything starting with `FAIL` needs a look. Everything a
verify does is rolled back automatically.

### 0. Before you paste

No step below deletes or rewrites rows (they change policies, views, functions
and add new tables), so these exports are a safety net, not a requirement for
the SQL to work. Take them anyway — do not assume the Free plan gives you a
restore point. In **Table Editor**, open each table → **Export → CSV**:

- `team_members` (the roster and each person's admin/staff level) — **do this one for sure**
- `products`, `movements`, `invoices`, `invoice_items`, `customers`, `suppliers`,
  `purchase_orders`, `daily_order_counts`, `couriers`, `shipments`
- `shopify_orders` / `shopify_order_items` are optional (large, re-syncable from Shopify)
- Do **not** export `shopify_token_cache` (it holds a secret)

Keep `ROLLBACK_access_control_and_team_board.sql` handy in its own tab.

### 1. Paste order

| # | File | You should see |
|---|---|---|
| 1 | `schema_access_control_fix_block0_precheck.sql` | Red box *ACCESS-CONTROL PRE-CHECK*: "6 account(s) keep access, 1 account(s) WILL LOSE ACCESS", the one being `team@…` with its last sign-in. Anyone else listed under WILL LOSE ACCESS — stop and check. Read-only. |
| 2 | `schema_access_control_fix_block1_policies.sql` | `BLOCK 1 APPLIED`. **From here `team@` can no longer read or write anything**, so do this when nobody needs that login. |
| 3 | `schema_access_control_fix_block2_views.sql` | `BLOCK 2 APPLIED` |
| 4 | `schema_access_control_fix_block3_rpcs.sql` | `BLOCK 3 APPLIED` |
| 5 | `schema_access_control_fix_block4_verify.sql` | `RESULT: ALL PASS`. |
| 6 | `team_notice_board_stage_a_block1_schema.sql` | `STAGE A BLOCK 1 APPLIED` (or `STOP: the access-control pack is not applied` — go back to step 2) |
| 7 | `team_notice_board_stage_a_block2_functions.sql` | `STAGE A BLOCK 2 APPLIED` |
| 8 | `team_notice_board_stage_a_block3_realtime.sql` | `STAGE A BLOCK 3 APPLIED` |
| 9 | `team_notice_board_stage_a_block4_verify.sql` | `RESULT: ALL PASS`. A `SKIP` line for order notes only appears if the database has no orders at all. |

If a step times out, stop there and send the file name. If a verify shows
`FAIL`, send that line; do not continue.

### 2. After the SQL

- Retire `team@` in **Authentication → Users** (it has no access after step 2 anyway).
- Check on a phone: signing in as a staff member, a stock move, receiving a PO
  and confirming a direct order all still work; the stock history now shows the
  signed-in member's real name and title.
- Open **Team Board** as an admin and post a test notice, then add a note on an
  order. Until step 6-8 are applied the Team Board shows "Team Board is not set
  up yet, ask an admin" and posting shows the real database error.

### 3. Undo

`ROLLBACK_access_control_and_team_board.sql` undoes Stage A **and** the pack in
one go. It **deletes every notice, seen record and order note**, and reopens the
access gaps. It ends with its own check (`RESULT: ALL PASS` in the red box).

### What changed in the stock functions (block 3)

`adjust_stock`, `confirm_direct_order` and `receive_purchase_order` now require a
`team_members` row for the caller and take the member name (`team_members.name`)
and title (`team_members.title`) from that row via `auth.uid()`. The
`p_member_name` / `p_member_role` parameters are kept so currently installed
app versions keep working, but their values are ignored. Frontend callers
(unchanged — they keep sending the values, harmlessly):
`src/db/storage.js` (`adjustStock`, `receivePurchaseOrder`, `confirmDirectOrder`),
`src/screens/stock/StockMove.jsx`, `src/screens/po/PODetail.jsx`,
`src/screens/orders/DirectOrderDetail.jsx`. Not covered: `createProduct`,
`createDirectOrder` and `upsertDailyOrderCount` still write client-supplied
names (`member_name`, `created_by`, `entered_by`) directly into their tables.
