# QuickCart Go-Live Runbook (P6-4)

A step-by-step checklist for the owner (and whoever helps with IT). Tick each box in order. Nothing here needs GST setup: the store's CA handles GST, the app only gives them clean Excel exports.

Related docs: [RUNBOOK.md](./RUNBOOK.md) (backups, restore, incidents) · [DEPLOY_NOTES.md](./DEPLOY_NOTES.md) (migration details) · [POS_API.md](./POS_API.md) · [LOAD_TEST.md](./LOAD_TEST.md) · [SECURITY.md](./SECURITY.md) · [POS_CHEATSHEET.md](./POS_CHEATSHEET.md) (cashier keyboard sheet; print it before training day).

**Suggested calendar**

| When | What |
|---|---|
| T-14 to T-7 | Section 1 rehearsal, Section 2 secrets, hardware arrives |
| T-7 to T-3 | Section 3 data import into the *rehearsal* branch, Section 4 terminal setup, Section 5 staff training |
| T-3 to T-1 | 3-day parallel run (Section 6) |
| T-0 (cutover day, a Sunday night or early Monday) | Section 1B production cutover, final stock count, go |
| T+1 onwards | Section 7 day-2 operations |

---

## 1. Production database cutover

Why this needs care: the `retail_core` migration (`20261222000000`) **renames the stock/quantity columns in place and multiplies old quantities by 1,000** (whole units become milli-units). Old app code cannot run against the new columns, and new code cannot run against the old ones. So the database migration and the app deploy must be switched over together, inside a short maintenance window, with the store closed to writes.

### 1A. Rehearsal on a Neon branch (do this at least once, a week before)

- [ ] Neon console → create branch `rehearsal-YYYYMMDD` from the production main branch. Copy its **direct** (non-pooled) connection string.
- [ ] On your laptop, in the repo root, point everything at the branch only (never at production):
  ```bash
  export DIRECT_URL='<rehearsal branch direct url>'
  export DATABASE_URL="$DIRECT_URL"
  npx prisma migrate status                     # expect: baseline not applied yet
  ```
- [ ] Mark the baseline as already applied (production tables already exist, so the initial migration must NOT run):
  ```bash
  npx prisma migrate resolve --applied 20260920000000_initial_schema
  ```
- [ ] Pre-flight data checks (from DEPLOY_NOTES): legacy quantity columns must be within −2,147,483 … 2,147,483 whole units, and the migration role must be able to `CREATE EXTENSION pg_trgm`. Note duplicate trimmed barcodes (one lookup row is kept per code).
- [ ] Apply everything and time it:
  ```bash
  time npx prisma migrate deploy
  npx prisma migrate diff --from-url "$DIRECT_URL" --to-schema-datamodel prisma/schema.prisma --exit-code   # expect: No difference
  npx tsx scripts/reconcile.ts                    # expect: No ledger drift found.
  ```
  Write down how long `migrate deploy` took: that is your maintenance window (plan 3× that, minimum 30 min).
- [ ] Optional full local rehearsal of the data conversion: `bash scripts/verify-retail-core-migration.sh`.
- [ ] Smoke test the branch: set a **Vercel Preview** deployment's `DATABASE_URL`/`DIRECT_URL` to the branch (Preview scope only), open the preview URL, sign in as admin, make one POS sale, one online order, one return, close a shift. Then run `npx tsx scripts/reconcile.ts` again.
- [ ] If anything drifts, STOP and fix before continuing. Legacy history gaps can surface as `payment` drift for old collected orders (documented in DEPLOY_NOTES): record which and decide with the owner whether to accept them.
- [ ] Delete the rehearsal branch when done.

### 1B. Cutover (maintenance window, store closed for writes)

Pre-window (T-1 day):
- [ ] Announce a 1-hour maintenance window to staff. Riders finish and reconcile open deliveries first.
- [ ] Merge the release PR to `main` **but do not let Vercel promote it** (see step 4: we stage it). If auto-promotion is on, ask the developer to deploy with "Staged"/`--skip-domain`.
- [ ] Check GitHub Actions → "DB backup" ran green last night. Trigger it manually once more (Run workflow) right before the window.

In the window, in this exact order:

1. [ ] **Stop writes.** Close the store to online orders: as an ADMIN, click the **Store open** switch in the admin header and confirm (it calls `PUT /api/admin/config {isStoreOpen:false}`; managers do not see the switch). The header then shows "Store Closed" and online checkout answers 503. Tell cashiers to close the POS app (terminals queue offline sales and sync after, per RUNBOOK). Confirm no open shift is mid-sale.
2. [ ] **Snapshot.** Neon console → create branch `pre-cutover-YYYYMMDD-HHMM` from production main (this is your instant restore point; PITR also covers it). Note the timestamp.
   - [ ] **Overflow pre-flight** (must return 0 rows; otherwise `retail_core` aborts): `SELECT id, quantity FROM "OrderItem" WHERE quantity > 2147483;` (also check the legacy `Product`/`StockMovement` quantity columns, see DEPLOY_NOTES).
   - [ ] If a deploy fails inside `20261222000000_retail_core`, Prisma blocks further deploys with **P3009**. After fixing the data run `npx prisma migrate resolve --rolled-back 20261222000000_retail_core` and deploy again.
3. [ ] **Migrate the production database** (direct URL, not the pooled one):
   ```bash
   export DIRECT_URL='<production direct url>'
   export DATABASE_URL="$DIRECT_URL"
   npx prisma migrate resolve --applied 20260920000000_initial_schema   # first time only
   npx prisma migrate deploy
   ```
   From this moment the **old** app version errors on stock reads. That is expected; the store is closed.
4. [ ] **Promote the new app.** Vercel → the staged production deployment (built from the release commit) → *Promote to Production* (or `vercel promote <deployment-url>`). Confirm `DATABASE_URL` in Vercel is the pooled URL and env vars from Section 2 are present.
5. [ ] **Verify** (all must pass before reopening):
   - [ ] `https://<domain>/api/health` returns `{"ok":true,...}` and `buildId` equals the release commit.
   - [ ] `npx tsx scripts/reconcile.ts` (with production `DIRECT_URL`) prints `No ledger drift found.` (or only the drift you accepted in 1A).
   - [ ] Admin → Products shows stock in whole units as before (e.g. 24, not 24000).
   - [ ] One POS sale + one return + shift report on a paired terminal; run reconcile again.
6. [ ] **Reopen** the store with the same header switch. Watch Sentry and Vercel logs for 30 minutes.

### 1C. Rollback

| Situation | Action |
|---|---|
| Problem **before** step 3 | Nothing to undo. Reopen the store. |
| Problem **after step 3, before any real sale** (steps 3–5) | Vercel → promote the previous deployment (instant). Restore data: Neon → reset main to the `pre-cutover` branch/timestamp (or restore into a branch per RUNBOOK §3 and repoint `DATABASE_URL`/`DIRECT_URL`). Reopen on the old version. Nothing is lost because no writes were accepted. |
| Problem **after real sales were accepted** | Do **not** restore the snapshot: that would discard the new sales (DEPLOY_NOTES). Keep a copy of current data (Neon branch of main), fix forward with a hotfix deployment. Only restore if the owner accepts re-entering the lost sales from the printed bills. |

This is why Step 5 gates reopening: the rollback window is only the period before the first real sale.

---

### 1D. Known break: mobile app v1.0.x loses order history

Old app versions (1.0.x) fetched `GET /api/orders?email=...` with no token. That unauthenticated lookup leaked customer PII and **will not be reopened**. Orders now require a signed-in token, so v1.0.x users see an empty order list (the server answers 401 `{"error":"Please update the Semart app to see your orders","updateRequired":true}`; v1.0 swallows non-OK responses and shows no list). Users must update to **1.1.0**. Publish the 1.1.0 store build **before or alongside** the server deploy, and consider setting `MIN_APP_VERSION=1.1.0` once it is live.

## 2. Environment variables and secrets

One table for everything (merged from RUNBOOK §1, DEPLOY_NOTES and the code). "Req" = required for go-live.

### Vercel (Project → Settings → Environment Variables, scope: Production)

| Name | Req | Purpose / notes |
|---|---|---|
| `DATABASE_URL` | yes | Neon **pooled** URL (`-pooler` host) + `?sslmode=require&pgbouncer=true&connection_limit=1` |
| `DIRECT_URL` | yes (build) | Neon direct URL; used by migrations and tools |
| `NEXTAUTH_SECRET` (or `AUTH_SECRET`) | yes | 32+ random bytes (`openssl rand -base64 32`). App refuses to boot in production without it |
| `NEXTAUTH_URL` | yes | `https://<domain>` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (or `AUTH_GOOGLE_ID`/`AUTH_GOOGLE_SECRET`) | yes | Google sign-in (web + mobile token audience) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | yes | Bootstrap admin. Use a strong non-default password; delete the env vars after creating staff accounts if you prefer |
| `APP_EMAIL`, `APP_PASSWORD` (or `SMTP_HOST/PORT/USER/PASS/FROM_NAME`) | yes | OTP + digest email sender |
| `OWNER_EMAIL` | yes | Where the nightly digest is sent |
| `CRON_SECRET` | yes | Vercel sends it as `Authorization: Bearer …` to `/api/cron/*`. Without it the crons answer 401 |
| `CLOUDFLARE_R2_ACCOUNT_ID`, `CLOUDFLARE_R2_ACCESS_KEY_ID`, `CLOUDFLARE_R2_SECRET_ACCESS_KEY`, `CLOUDFLARE_R2_BUCKET_NAME`, `CLOUDFLARE_R2_PUBLIC_URL` | yes | Image uploads (without them uploads go to ephemeral disk on Vercel) |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | **REQUIRED** | Shared rate limiter (otherwise per-instance and ineffective on serverless) and the Redis health check. If missing in production (`NODE_ENV=production` and `VERCEL_ENV=production`) the app logs a loud startup warning and sends a Sentry message |
| `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN` | strongly | Error reporting |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | optional | Source-map upload at build only |
| `SENTRY_TRACES_SAMPLE_RATE`, `LOG_LEVEL` | optional | Default `0.05` / `info` |
| `NEXT_PUBLIC_FIREBASE_API_KEY`, `…_AUTH_DOMAIN`, `…_PROJECT_ID`, `…_STORAGE_BUCKET`, `…_MESSAGING_SENDER_ID`, `…_APP_ID` | yes | Public Firebase web config |
| `NEXT_PUBLIC_UPI_VPA` | optional | UPI id shown on receipts/QR |
| `TRUECALLER_CLIENT_ID` | optional | Mobile phone login |
| `MIN_APP_VERSION`, `LATEST_APP_VERSION` | optional | Force-update gate for the Android app (P5-6). Leave unset until a release must be forced; then set `MIN_APP_VERSION=1.2.0` etc. and redeploy (the app shows a blocking "Update required" screen to older installs) |
| `REVIEW_ACCOUNT_ENABLED`, `REVIEW_ACCOUNT_EMAIL`, `REVIEW_ACCOUNT_OTP` | **leave unset** | Play Store review login. Never enable in production for real |

### GitHub (Repo → Settings → Secrets and variables → Actions)

| Name | Used by | Notes |
|---|---|---|
| `DIRECT_URL` | db-backup, CI | Neon direct URL |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BACKUP_BUCKET` | db-backup | Nightly dump to R2 (03:00 IST) |
| `EXPO_TOKEN`, `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_TRUECALLER_CLIENT_ID` | mobile OTA/build | |
| `ANDROID_RELEASE_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `GOOGLE_SERVICES_JSON_B64` | build-apk | See SECURITY.md finding 5 before touching the keystore. **The release keystore is in git history**, so treat it as compromised: the owner should enroll the app in Play App Signing or request an upload-key reset from Play Console support, then rotate these secrets |
| `GITLEAKS_LICENSE` | secret scan | |

### Terminals (each Windows counter PC)

| Name | Where | Notes |
|---|---|---|
| `POS_URL` | system environment variable | `https://<domain>/admin/pos` (default is `localhost:3000`) |
| `SENTRY_DSN` | system environment variable | Optional crash reports from the desktop app |
| Terminal token | stored by the desktop app after pairing | Never type or share it; re-pair if a PC is replaced |

- [ ] Add every "yes" row, redeploy, then open `/api/health`.
- [ ] Confirm `ADMIN_PASSWORD` is not `admin123` and `test@google.com` login no longer works (SECURITY.md checklist).

---

## 3. Data migration from the current software (Vyapar)

Do this first on the rehearsal branch, then **repeat on production** on cutover day from a fresh export so stock is current. Keep every uploaded file and the preview screenshots.

### 3.1 Item master (Vyapar alias import)

- [ ] In Vyapar: Items → export to Excel (sheet "Export Items": Item name, Item code, Sale price, MRP, Current stock quantity, plus purchase price, unit, category when present).
- [ ] QuickCart Admin → Inventory (import wizard) → upload the `.xlsx` → **Preview**. The parser understands Vyapar's column aliases (see `docs/EXCEL_IMPORT_SPEC.md`). Check: row counts, items with missing codes, price/MRP warnings, negative stock rows.
- [ ] Fix problems in the spreadsheet and re-preview until errors = 0. Then **Commit**. (The same file hash cannot be committed twice; the wizard also offers *Rollback* for a bad import. Rollback is meant for the same day, before sales.)
- [ ] Spot check 20 items against Vyapar: name, price, MRP, barcode scans on a terminal.

### 3.2 Opening stock

Two options. Use **A** if the Vyapar numbers are trusted, **B** if you count the shelves.

- A. [ ] Admin → Inventory → **Opening stock** (`/admin/inventory/opening`): enter quantity and **cost price** per item (and batch/expiry for batch-tracked items) → post. This is a one-time action per item: it writes an `OPENING` stock movement and sets `avgCost`. Do it **before the first purchase**.
- B. [ ] Admin → **Stock audit** (`/admin/stock-audit`): create an audit (scope ALL, or by rack), count with the phone/handheld, review variances, **Apply**. Adjustments are written to the stock ledger.
- [ ] Afterwards run `npx tsx scripts/reconcile.ts`: stock drift must be zero.

### 3.3 Opening party balances (khata)

Uses the bulk party import (`POST /api/admin/parties/import`). Parties are created with a ledger **OPENING** entry, so balances reconcile.

- [ ] In Vyapar: Parties → export to Excel ("Party" report). Needed columns (any of these header names work):
  - name: `Party Name` / `Name` / `Customer Name`
  - phone: `Phone No.` / `Phone Number` / `Contact Number` / `Mobile`
  - opening balance in **rupees**: `Opening Balance` / `Balance` / `Receivable Balance`; for what *you owe*: negative number, a `Payable Balance` column, or `Balance Type` = `To Pay`
  - optional: `Type` (Customer/Supplier/Both; defaults to Customer, or Supplier when you owe them), `Address`, `Credit Limit`
- [ ] Sign convention: **positive = party owes you** (to collect). Negative / "To Pay" = you owe them.
- [ ] Sign in as admin or manager → **Parties** (`/admin/parties`) → **Import Excel** → choose the `.xlsx`. The page shows a preview (nothing is saved yet): counts of new / already-existing / error rows and the totals **To receive** and **To pay**, which must equal Vyapar's receivable/payable totals. Use the "Errors & duplicates" tab to see problem rows (bad phone, bad amount, duplicate phone in the file); they are skipped, so fix the sheet and choose the file again to re-preview.
- [ ] Click **Import N parties** to commit. Existing parties (same phone, or same name without phone) are skipped, so re-running is safe. The result line shows created / skipped / invalid counts and any per-row failures.
- [ ] Verify: Admin → Parties totals "To receive" / "To pay" match Vyapar; reconcile shows no `party` drift.
- [ ] Customers with an app account are auto-linked by phone, so their khata appears under their account.

The UI calls `POST /api/admin/parties/import` (`mode=preview`, then `mode=commit`); scripts can use the same endpoint.

---

## 4. Terminal setup (repeat per counter PC)

Hardware per P6-5: Windows mini-PC, **RETSOL RTP-81** receipt printer with the cash drawer on its RJ11 port, 2D barcode scanner, **label printer** (TSC TE244 or similar), customer display (second monitor), UPS, 4G dongle as backup internet.

### 4.1 Install

- [ ] Install the latest Windows `QuickCart POS Setup x.y.z.exe` (GitHub Actions → build-desktop artifact, or `npm run desktop:dist`). Allow it through SmartScreen on first run.
- [ ] Set the system environment variable `POS_URL=https://<domain>/admin/pos`, then start the app. It auto-updates on later releases.
- [ ] Set Windows power plan to never sleep; set the PC to start the POS app at login.

### 4.2 Pair the terminal

1. [ ] Admin signs in on the web, opens POS terminals (or calls the API) and creates a terminal: `POST /api/admin/pos/terminals/pair` with `{"action":"create","name":"Counter 1","storeId":"main"}`. A one-time **pairing code** is shown; it expires in 10 minutes and works once.
2. [ ] On the counter PC, enter the code in the desktop app's pairing screen (`{"action":"exchange","code":…,"deviceFingerprint":…}` underneath). The app stores a terminal token. (If the pairing screen is missing in your build, ask the developer: the exchange call is documented in POS_API.md.)
3. [ ] Admin → POS terminals list shows "Counter 1" with a recent *last seen*.
4. [ ] The cashier signs in with their own staff account, then **Open shift** with the opening float and denomination count.

### 4.3 Printer, label printer, customer display

- [ ] **RETSOL RTP-81**: install the manufacturer's Windows driver so it appears in Windows Printers & scanners (name it `RTP-81`). Paper size 80 mm. In the POS header printer dropdown choose it; run **Test print**.
- [ ] **Label printer** (TSC TE244 / TSPL): install its driver, pick it in the POS label printer setting, print one test label from Admin → Labels (barcode must scan).
- [ ] **Customer display**: connect the second monitor (extended desktop), open the customer display from the POS menu; it should show the running bill on the second screen.
- [ ] Set the store's receipt header/footer, UPI id and invoice prefix in Admin → Settings.

### 4.4 Hardware test checklist (sign off per terminal)

| # | Test | Pass when | ✔ |
|---|---|---|---|
| 1 | Test print | Receipt prints silently, no dialog, text is not clipped | ☐ |
| 2 | **Receipt cut** | Paper is cut automatically after every receipt | ☐ |
| 3 | **Drawer kick on cash only** | Cash sale opens the drawer. UPI-only, card-only and credit-only sales do **not** open it. Split cash+UPI opens it | ☐ |
| 4 | Cash return / petty payout | Drawer opens for cash refund and petty payout | ☐ |
| 5 | **QR scan** | 2D scanner reads a receipt/invoice QR into the returns lookup, and a UPI QR on a phone screen | ☐ |
| 6 | Barcode scan | Scan 5 different items, each adds one line instantly | ☐ |
| 7 | **Label print** | Label prints at the right size; the printed barcode scans back to the same item | ☐ |
| 8 | Customer display | Shows items and total, clears after the sale | ☐ |
| 9 | Offline | Unplug internet, make 3 bills, reconnect: they sync with no duplicates | ☐ |
| 10 | Power cut | Pull the mains with UPS attached: PC and printer keep working for 10 minutes | ☐ |
| 11 | 4G backup | Switching to the dongle keeps the POS working | ☐ |
| 12 | Shift close | Close the test shift with a denomination count; the Z report prints; variance is ₹0 | ☐ |

Void or return every test bill and close the test shift before real trading.

---

## 5. Staff

- [ ] Admin → Staff (admin-only): create one account per person with their **own** login, never share. Roles: `CASHIER`, `MANAGER`, `ADMIN`; riders as `RIDER` (they use the mobile app).
- [ ] Set each cashier/manager **PIN** (4–6 digits; five wrong tries lock it for 15 minutes; resetting the PIN clears the lock). PINs approve petty payouts over the threshold and manager overrides.
- [ ] Permissions: cashiers get sale, return, shift, credit sale and petty payout by default. Grant `pos.discount`, `pos.price_override`, `pos.void`, `pos.credit_override` only to managers. Revoke a default with a `!` prefix (e.g. `!pos.petty_payout`). Check the permission matrix in POS_API.md.
- [ ] Training (2 × 1 hour, a week before the parallel run), using [POS_CHEATSHEET.md](./POS_CHEATSHEET.md), printed and taped at each counter: keyboard billing, scanning, loose items by weight, split tender, returns, void (manager), petty payout with PIN, opening and closing a shift with denomination count, what to do when the internet drops.
- [ ] Each cashier does 10 practice bills + 1 return + 1 shift close on the rehearsal environment.
- [ ] Riders: sign into the app, see the Rider screen, complete one dummy delivery with COD deposit.

---

## 6. Operations: parallel run, cutover day, rollback

### 6.1 Three-day parallel run (old system stays the book of record)

For three trading days, **every bill is rung in both systems**: Vyapar (official) and QuickCart (on the production DB, fresh import from 3.x).

Daily:
- [ ] Morning: open shifts in QuickCart; confirm cash floats match the Vyapar drawer opening.
- [ ] Evening: close shifts with the denomination count. Compare, for the day:
  - total sales (QuickCart Z report vs Vyapar day report), by cash / UPI / credit
  - bill count
  - closing stock for 20 fast-moving items
  - closing party balances for the 5 biggest khata customers
- [ ] `npx tsx scripts/reconcile.ts` must print `No ledger drift found.`
- [ ] Log every mismatch in a sheet (bill no., amount, cause). Typical causes: a bill rung in only one system, wrong price, wrong loose-item weight.
- [ ] Day 3 exit rule: two consecutive days with sales difference under ₹100 and no unexplained stock or khata differences, and the CA has seen a sample of the exports. Otherwise extend the parallel run.

### 6.2 Cutover day

- [ ] Close the last Vyapar day. Take a final Vyapar export (items, parties).
- [ ] Final stock count (Stock audit, ALL scope) the evening before or at opening; apply it.
- [ ] Re-import party balances only for parties that changed (re-running skips existing parties; for changes post a payment-in/out from Admin → Parties).
- [ ] Reconcile = zero drift. Take a Neon branch `go-live-YYYYMMDD` as the "day-zero" snapshot and trigger the DB backup workflow.
- [ ] Open shifts on all terminals; switch the old system to **read-only reference** (do not delete it for 90 days).
- [ ] Owner is physically present for the first two hours; one developer on call all day. Sentry and `/api/health` monitors are on and alerting your phone.

### 6.3 Rollback plan (after cutover)

Decision rule: roll back to Vyapar if, in the first 3 days, there is any of: a bill that cannot be printed/completed for more than 10 minutes with no workaround, unexplained drift after reconcile, or stock/khata numbers that cannot be trusted.

1. Switch counters back to Vyapar immediately; ring the bills raised in QuickCart since the last good state in Vyapar from the printed receipts (the receipts are the record).
2. Keep the QuickCart production data untouched: do **not** restore the database snapshot over live data (that destroys the real sales). Fix forward, then re-run the parallel run for 2 more days.
3. Application bugs: Vercel → promote the previous deployment (instant). Schema is additive since go-live, so the previous deployment keeps working.
4. Data corruption: restore into a Neon branch from PITR (RUNBOOK §3), verify with reconcile, then repoint the app.

---

## 7. Day-2 operations

### Every day
- [ ] **Z close**: each cashier closes their shift with the denomination count at end of day; the manager checks the variance (target ₹0; investigate anything beyond ±₹10) and prints/saves the Z report. Never leave a shift open overnight.
- [ ] **Nightly digest**: arrives at the owner's email around 22:30 IST (Vercel cron `0 17 * * *` UTC). If it does not arrive: check `CRON_SECRET`, `OWNER_EMAIL`, and Vercel → Cron Jobs logs.
- [ ] Review the digest: sales, cash vs UPI vs credit, low stock, expiring batches (the expiry alert also runs daily at 09:00 IST).

### Every week
- [ ] **Backups check**: GitHub Actions → "DB backup" green every night (03:00 IST); a recent object exists in the R2 bucket; Neon PITR is set to 7 days. Weekly 5-minute check, see RUNBOOK §2.
- [ ] Run `npx tsx scripts/reconcile.ts` against production (or ask the developer); it must report no drift. (An automated nightly job is plan item P6-3; until it exists, do it manually.)
- [ ] Review slow or failing checkouts in Sentry; check the uptime monitor history.

### Every month
- [ ] **CA pack**: Admin → Reports → CA pack, choose the month, download the Excel pack (sales, purchases, expenses, party ledgers) and send to the CA by the 3rd. Keep a copy.
- [ ] Physical stock audit of one category or rack (rotating), apply the variances.
- [ ] Restore drill once per quarter (RUNBOOK §3) and after any major schema change.
- [ ] Review staff accounts: deactivate leavers the same day, rotate PINs for anyone who left.
- [ ] `npm audit --omit=dev` and dependency updates (developer).
