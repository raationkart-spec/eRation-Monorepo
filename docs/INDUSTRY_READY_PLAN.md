# QuickCart → Industry-Ready Plan (Vyapar-grade POS + Inventory)

**Target:** one general store in a tier-2 city (Siliguri). ~300 daily app users, 1–2k transactions/day, mostly POS counter sales plus online delivery orders.
**Goal:** POS and inventory at least as good as Vyapar for daily billing, stock, purchases, khata, cash book and reports. Keep what we already have that Vyapar lacks: our own delivery app, live stock sync and a loyalty wallet.

> **Scope decisions (Dec 2026, from the owner):**
> - **GST / tax is out of scope.** The store's CA handles GST filing. The app does **not** compute GST, print tax splits, or produce GSTR/Tally exports. It only provides clean sales/purchase Excel exports the CA can use.
> - **No payment gateway for now.** Online orders stay COD (cash or UPI at the door). Razorpay is deferred.
> - **Must have:** a proper **cash book / cashflow statement** and **party ledgers (khata)**, so the owner knows where every rupee went: sales, change returned, petty payouts, expenses, purchases, udhaar.

This document is written to be handed to implementation agents. Every task has an **ID**, **files**, **what to build**, and **acceptance criteria (AC)**. Tasks in the same phase can run in parallel unless they list `depends:`.

---

## 0. Where we stand today (audit summary, Dec 2026)

**Already solid, keep and build on it:**
- **Atomic stock deduction:** conditional `updateMany`, sorted IDs, retries on serialization errors (`lib/inventory/concurrency.ts`).
- **Stock ledger:** the `StockMovement` table, written by POS, online orders and adjustments (`lib/inventory/ledger.ts`).
- **POS idempotency:** canonical payload hash, replay, 409 on mismatch (`lib/pos/idempotency.ts`).
- **Role checks:** `assertAuthorizedRoles` re-reads role and `isActive` from the DB (`lib/authGuard.ts`).
- **Desktop shell:** Electron client with silent thermal printing via GDI, a print queue and retry (`desktop/src`).
- **Barcode scanning:** keyboard-wedge detection on POS, camera scanner on mobile.
- **Excel import:** preview/commit with file-hash dedupe.
- **Mobile basics:** OTA updates, reorder, voice search.

**Critical problems (must fix before anything else):**

| # | Problem | Where |
|---|---|---|
| S1 | `GET /api/orders?phone=<digits>` returns *any* customer's orders, with no login (`contains` match). Mobile only works through this hole. | `app/api/orders/route.ts:36-42` |
| S2 | `test@google.com` / `123456` permanent login backdoor in production | `app/api/auth/{verify,verify-otp,otp,send-otp}` |
| S3 | Gmail address and app password hardcoded as fallback | `lib/mailer.ts:4-5` |
| S4 | Release keystore committed to git, plus a hardcoded keystore password fallback | `Mobile-app/release-keystore.b64`, `Mobile-app/scripts/configure-release-signing.js` |
| S5 | Guest order reads, cancel by phone, token balance by email, and an unauthenticated `supabase-sync` user overwrite | `app/api/orders/[id]`, `.../cancel`, `app/api/user/tokens`, `app/api/auth/supabase-sync` |
| S6 | OTPs logged in plaintext and generated with `Math.random` | `lib/mailer.ts:12`, OTP routes |
| D1 | The order status API accepts any transition (DELIVERED→PLACED, CANCELLED→DELIVERED) | `app/api/admin/orders/[id]/status/route.ts` |
| D2 | A double-cancel race can restore stock and tokens twice (the check runs outside the transaction) | admin status route, `app/api/orders/[id]/cancel` |
| D3 | Import rollback overwrites stock to pre-import values, wiping later sales. Snapshots are capped at 1000 rows, and no ledger rows are written. | `app/api/admin/inventory/import/**` |
| D4 | Product edit and bulk upload set `stockQty` directly, with no ledger entry | `app/api/admin/products/route.ts:243`, `products/bulk` |
| D5 | Coupon `usedCount` is incremented without a guard, so the limit can be exceeded | `app/api/orders/route.ts ~303`, `lib/coupon.ts` |
| D6 | `isStoreOpen` and `minOrderValue` are never enforced on online orders | `app/api/orders/route.ts` |
| D7 | POS customer name/phone carry over to the next bill. An empty cash-tendered field counts as exact payment. | `components/pos/PaymentModal.tsx` |
| D8 | The POS catalog cache is capped at 2000 products; anything beyond is silently missing | `app/api/admin/pos/products/route.ts` |
| D9 | Idempotency keys never expire (POS sets no `expiresAt`, and cron is not scheduled; Vercel cron sends GET, the route accepts only POST) | `lib/pos/idempotency.ts`, `app/api/cron/*` |

**Vyapar-parity gaps (big ones):**
- **Cash book:** no record of petty cash payouts, expenses, or a daily cashflow statement.
- **Costing:** no cost price, so no profit and no stock valuation.
- **Purchasing:** no suppliers, purchase bills or purchase returns.
- **Units:** no loose/weighted items (quantities must be whole numbers, so 250 g can't be sold).
- **Billing:** no discounts (line or bill), split tender, returns or credit notes, multiple held bills, or round-off.
- **Khata:** no customer udhaar and no party ledger.
- **Cash:** no shift open/close or X/Z report.
- **Offline:** no offline POS; the Electron shell loads a remote URL and dies when the network drops.
- **Reports:** one daily report only. Missing item-wise, category-wise, profit, day book, cashflow, stock summary and Excel/PDF export.
- **Batch/expiry:** none.
- **Labels:** no barcode label printing, no ESC/POS cash drawer kick.
- **Ops:** no monitoring (Sentry), no CI tests, an in-memory rate limiter, no caching or pagination on the catalog.
- **App:** no push notifications, addresses on mobile are local-only. (Online payment is intentionally deferred.)

---

## Architecture decisions (agents must follow)

1. **Money:** integer **paise** everywhere (already the convention).
2. **Quantity:** move to an integer **milli-unit** (`qtyMilli`, where 1 pc = 1000 and 0.250 kg = 250). It avoids floats and keeps atomic integer updates. `Product.stockQty` becomes `stockMilli BigInt` (or Int; max 2.1M units is fine) via migration, with a compatibility getter. **Do not use Decimal for stock.**
3. **No tax engine.** Prices are the final selling price (MRP-inclusive, as printed). No GST fields, no tax math. Bill math is only: line discount → bill discount → round-off to the rupee.
4. **Bill numbering:**
   - **Format:** gapless, per series, per financial year, e.g. `SM/25-26/000123`. (Clean sequential numbers also keep the CA happy.)
   - **Mechanism:** a `DocumentSeries` table (`seriesKey`, `fy`, `next`) incremented with `UPDATE ... RETURNING` inside the sale transaction. Never use a Postgres SEQUENCE, because it burns numbers on rollback.
   - **Series:** POS, online, return and purchase each get their own series.
5. **Ledger-first (three ledgers):**
   - **Stock ledger:** every stock change goes through `lib/inventory/ledger.ts`. Nothing writes `stockQty` directly.
   - **Party ledger (khata):** every customer/supplier balance change goes through `lib/accounts/partyLedger.ts`.
   - **Cash book:** every rupee in or out of the store goes through `lib/accounts/cashbook.ts` as a `CashbookEntry` against a money account (`CASH_DRAWER`, `UPI`, `BANK`, `OWNER`). Sales, change returned, refunds, petty payouts, expenses, purchase payments, supplier payments, khata collections, rider COD deposits and owner withdrawals all post here. The cashflow statement is just a report over this table.
6. **Offline POS:**
   - **Architecture:** local-first. The Electron app bundles the POS UI with a **local SQLite** database (better-sqlite3) holding the catalog, customers and a sales queue.
   - **Sync:** syncs to the cloud over an outbox. Sales sync with their client idempotency key (already supported server-side).
   - **Invoice numbers offline:** the terminal reserves **offline number blocks** (e.g. 200 numbers) from `DocumentSeries`.
   - **Stock while offline:** the server is the source of truth. Offline sales may drive stock negative, and that gets flagged in a "negative stock" report. Do not block the sale (Vyapar behaves the same way).
7. **Validation:** introduce `zod` for every API input. Shared schemas go in `lib/schemas/`.
8. **Infra:**
   - **Database:** Neon **pooled** URL plus `directUrl` for migrations.
   - **Rate limiting and cache:** Upstash Redis.
   - **Monitoring:** Sentry on web, desktop and mobile.
   - **Cron:** Vercel Cron via `vercel.json` (GET handlers with a `CRON_SECRET` bearer).
9. **Single store now, multi-store-ready:** add `storeId` (default `"main"`) to Product, Order, StockMovement, Shift and DocumentSeries now. It costs nothing today and saves a rewrite later.

---

## Phase 0: Stop the bleeding (security + data integrity) — **Week 1**, all tasks parallel

> No new features ship until Phase 0 is merged. Every task must include tests.

**P0-1 Close the order IDOR (S1, S5)**
- **Files:** `app/api/orders/route.ts`, `app/api/orders/[id]/route.ts`, `app/api/orders/[id]/cancel/route.ts`, `app/api/user/tokens/route.ts`, `Mobile-app/lib/api.ts`.
- **What to build:**
  - Remove the `?phone=` and `?email=` lookups entirely. Orders are readable only by the authenticated owner (web session or mobile bearer token) or by staff (role checked against the DB, not the token).
  - Guest orders get a random `accessToken` (32 bytes) returned at creation, required to view or cancel.
  - Mobile must send `Authorization: Bearer` on `getOrders`, `getOrder` and `getTokenBalance`.
- **AC:** an integration test proves an unauthenticated `GET /api/orders?phone=9` returns 401, and user A cannot read or cancel user B's order.

**P0-2 Kill the backdoor and fix OTP (S2, S6)**
- **What to build:**
  - Remove the `test@google.com` bypass. If store review needs it, gate it behind `REVIEW_ACCOUNT_ENABLED=true` plus a dedicated non-admin user with no tokens.
  - Generate OTPs with `crypto.randomInt`, hash them in the DB (sha256 + salt), give them a 5-minute TTL, and allow at most 5 attempts.
  - Stop logging OTPs.
- **AC:** grep finds no `test@google.com` in `app/`, and the tests pass.

**P0-3 Secrets (S3, S4)**
- **What to build:**
  - Remove hardcoded fallbacks in `lib/mailer.ts` and `configure-release-signing.js`; fail fast if env is missing.
  - `git rm --cached Mobile-app/release-keystore.b64`, add it to `.gitignore`, and move the keystore to GitHub Actions secrets / EAS credentials.
  - **Human task:** rotate the Gmail app password. The keystore cannot be rotated if the app is on the Play Store with app signing by Google, so check that and use Play App Signing upload-key reset.
  - Purge the secrets from git history with `git filter-repo`, coordinated with the owner.
- **AC:** gitleaks in CI passes.

**P0-4 Lock auth sync routes**
- **What to build:** `app/api/auth/supabase-sync` and `firebase-sync` must verify a provider ID token server-side before upserting, or be deleted if unused.
- **Mobile token:** the role claim in the mobile token is ignored; always load the user from the DB through `assertAuthorizedRoles`.

**P0-5 Order state machine on the server (D1, D2)**
- **What to build:**
  - New `lib/orders/stateMachine.ts` with the allowed transitions map.
  - The status route validates the transition **inside** the transaction using a conditional update: `updateMany({ where: { id, status: from }, data: { status: to } })`. If count is 0, return 409.
  - Cancel and restore run only when that conditional update succeeds.
  - Add `actorId` to `OrderStatusHistory`.
- **AC:** a concurrency test with 2 parallel cancels results in exactly one restore.

**P0-6 Ledger-only stock writes (D3, D4)**
- **What to build:**
  - Product edit and bulk upload must not set `stockQty`. Stock changes go through the adjust endpoint, which writes a ledger row.
  - Import commit writes an `EXCEL_IMPORT` movement per row.
  - Rollback applies **inverse deltas** (`IMPORT_ROLLBACK`), not absolute snapshots, and is chunked (batches of 200) or moved to a background job.
  - Remove the 1000-row snapshot cap.
- **AC:** import, then a sale, then rollback keeps the sale's deduction.

**P0-7 Order guards (D5, D6)**
- **What to build:**
  - Coupon increment uses `updateMany({ where: { id, OR: [{ usageLimit: null }, { usedCount: { lt: usageLimit } }] } })` and rejects when count is 0.
  - Enforce `isStoreOpen` and `minOrderValue`.
  - Normalize `paymentMethod`.
  - Ignore client-sent item `name`, `unit` and `emoji`; read them from the DB.

**P0-8 POS quick fixes (D7, D8, D9)**
- **What to build:**
  - Reset customer fields after each sale. Require a tendered amount for CASH (default to the total only when the cashier taps "Exact").
  - Catalog sync pages through everything (cursor, 500 per page) or uses delta sync (`updatedAt > lastSync`).
  - POS idempotency keys get `expiresAt = now + 7d`.
  - The cron route accepts GET with `Authorization: Bearer ${CRON_SECRET}`; add `vercel.json` crons.
  - The receipt route filters by `channel: POS` for cashiers.
  - Stop returning raw `error.message` on 500s.

**P0-9 Security headers + zod baseline**
- **What to build:**
  - Security headers in `next.config.ts`: HSTS, X-Frame-Options, CSP report-only first, Referrer-Policy.
  - `middleware.ts`: redirect `/admin/**` to login when there is no session (defense-in-depth; the APIs already check).
  - Add `zod`, and validate `POST /api/orders` and `POST /api/admin/pos/orders` first.

**P0-10 CI that actually tests**
- **What to build:** a `.github/workflows/ci.yml` on every PR that runs:
  - `npm ci`, `tsc --noEmit`, `eslint`, `vitest`
  - integration tests against a Postgres service container with `prisma migrate deploy`
  - gitleaks
  - mobile `tsc`
- **AC:** branch protection on `main` requires it.

---

## Phase 1: Foundation for Vyapar parity (schema + infra) — **Week 2**

Merge as one coordinated migration set. **P1-1 is the blocker; the other P1 tasks can run in parallel after it.**

**P1-1 Schema migration "retail core"** (single owner agent)

Add to `prisma/schema.prisma`, with a migration and backfill script:
- **Product:**
  - `costPrice Int?` (paise, last purchase rate), `avgCost Int?` (weighted average, paise per base unit)
  - `uom` enum (`PCS`, `KG`, `G`, `L`, `ML`, `PACK`, `BOX`, `DOZEN`), `isLoose Boolean`, `qtyStepMilli Int @default(1000)`
  - `stockMilli Int` replacing `stockQty`, migrated as `stockQty*1000`. Keep `stockQty` as a deprecated column during the transition, or rename it.
  - `lowStockMilli`, `reorderLevelMilli`, `reorderQtyMilli`
  - `trackBatch Boolean @default(false)`, `wholesalePrice Int?`, `wholesaleMinQtyMilli Int?`
  - `alternateUnits Json?`: e.g. 1 BOX = 24 PCS, each with its own barcode and price
  - `storeId String @default("main")`
- **ProductBarcode** (`productId`, `code @unique`, `unitMultiplierMilli`, `priceOverride Int?`) for multiple barcodes per item (MRP-wise packs and box/piece). Migrate the existing `Product.barcode` into it.
- **Batch** (`productId`, `batchNo`, `mfgDate?`, `expiryDate?`, `mrp`, `costPrice`, `qtyMilli`), plus `OrderItem.batchId?` and `StockMovement.batchId?`.
- **Party** (customers and suppliers):
  - `type CUSTOMER|SUPPLIER|BOTH`, `name`, `phone @unique?`, `address`
  - `creditLimit Int?`, `openingBalance Int`, `balance Int` (positive means they owe us)
  - `userId String? @unique` to link app users
- **PartyLedgerEntry** (`partyId`, `type SALE|PAYMENT_IN|PAYMENT_OUT|PURCHASE|SALE_RETURN|PURCHASE_RETURN|OPENING|ADJUSTMENT`, `debit`, `credit`, `balanceAfter`, `refType`, `refId`, `note`, `actorId`).
- **Purchase** (`supplierId`, `billNo`, `billDate`, `docNumber`, `subtotal`, `discount`, `otherCharges`, `total`, `paid`, `status DRAFT|POSTED|CANCELLED`), **PurchaseItem** (with `qtyMilli`, `freeQtyMilli`, `rate`, `batch` fields), **PurchaseReturn**. The supplier's bill total is entered as-is (the CA reads tax off the physical bill).
- **OrderItem additions:**
  - `qtyMilli`, `discount` (line), `costAtSale` (for profit), `batchId?`, `returnedQtyMilli @default(0)`
- **Order additions:**
  - `invoiceNumber String? @unique`, `partyId?`
  - `roundOff`, `billDiscount`, `shiftId?`, `terminalId?`, `cashierId?`
  - `cashTendered Int?`, `changeGiven Int?` (paise; see P2-A6)
  - `dueAmount Int @default(0)` (credit sale)
  - `originalOrderId?` (for returns/exchanges), `type SALE|SALE_RETURN`
- **Payment:** allow multiple rows per order (it already does at the schema level). Add `PaymentMethod` values `CREDIT` (khata) and `WALLET`.
- **Shift** (`terminalId`, `cashierId`, `openedAt`, `closedAt`, `openingFloat`, `expectedCash`, `countedCash`, `variance`, `denominations Json`, `status`).
- **CashbookEntry** (the cash book; one row per rupee movement):
  - `account CASH_DRAWER|UPI|BANK|OWNER`, `direction IN|OUT`, `amount` (paise, always positive)
  - `type`: `SALE`, `SALE_REFUND`, `PETTY_PAYOUT`, `EXPENSE`, `PURCHASE_PAYMENT`, `SUPPLIER_PAYMENT`, `KHATA_COLLECTION`, `RIDER_COD_DEPOSIT`, `CASH_IN` (e.g. float top-up), `OWNER_WITHDRAWAL`, `BANK_DEPOSIT` (drawer → bank, posts OUT on drawer and IN on bank), `OPENING`, `ADJUSTMENT`
  - `category String?` (for petty/expense: tea, transport, labour, cleaning, loading/unloading, donation, misc; editable list in settings)
  - `paidTo String?` (free text, e.g. "Ramu - auto", "Delivery boy"), `note`, `refType`, `refId`, `shiftId?`, `terminalId?`, `actorId`, `approvedById?`, `createdAt`
  - Index `(account, createdAt)`, `(type, createdAt)`, `(shiftId)`.
  - Sale change is **not** a separate OUT row: a cash sale posts IN for the bill total only (tendered − change). Tendered and change are stored on the Order for the receipt and audit.
- **Terminal** (`id`, `name`, `storeId`, `deviceFingerprint`, `lastSeenAt`, `offlineBlockStart/End`).
- **DocumentSeries** (`key`, `fy`, `prefix`, `next`), `@@id([key, fy])`. Replace `order_number_seq` for invoices; keep `orderNumber` for internal/online tracking.
- (No separate Expense model: expenses are `CashbookEntry` rows with `type EXPENSE`, plus optional bill photo `attachmentUrl`.)
- **StoreConfig additions:**
  - legal name, address, phone, FSSAI no (receipt header)
  - receipt footer and terms, UPI VPA (for the receipt QR)
  - `roundOffMode`, `allowNegativeStock`, `printerSettings Json`
  - `pettyPayoutMaxWithoutApproval Int @default(5000)` (₹50), `pettyCategories String[]`, `cashDenominations Int[]` (default 2000, 500, 200, 100, 50, 20, 10, 5, 2, 1 in rupees)
- **AuditLog** (`actorId`, `action`, `entity`, `entityId`, `before Json`, `after Json`, `ip`, `at`).
- **StaffPermission** or a `permissions String[]` on User, e.g. `pos.discount`, `pos.price_override`, `pos.void`, `pos.return`, `pos.credit_sale`, `pos.petty_payout`, `cashbook.expense`, `cashbook.view`, `inventory.adjust`, `purchase.post`, `reports.profit`, `settings.edit`.
- **Indexes:**
  - `pg_trgm` GIN on `Product.name`
  - `Order(invoiceNumber)`, `Order(partyId, createdAt)`, `Order(shiftId)`, `PartyLedgerEntry(partyId, createdAt)`, `Batch(productId, expiryDate)`
- **Guard:** price override can never go above the item's MRP (Legal Metrology rule; enforced server-side). Expired batches cannot be sold.
- **AC:**
  - `prisma migrate deploy` passes on a copy of prod data.
  - The backfill script is idempotent.
  - All existing tests pass using the compatibility layer.

**P1-2 Infra hardening** (parallel with P1-1)
- **Database:** Neon pooled `DATABASE_URL` (`-pooler`, `pgbouncer=true&connection_limit=1`) plus `DIRECT_URL` for migrations.
- **Redis:** Upstash for the `lib/rateLimit.ts` replacement (same interface), applied to auth/OTP, order create, coupon validate and the POS checkout endpoints.
- **Sentry:** `@sentry/nextjs`, `@sentry/electron`, `sentry-expo`, with release tags from git SHA.
- **Structured logging:** pino JSON with request ID, never logging PII or OTPs.
- **Health:** `/api/health` checks DB and Redis, wired to uptime monitoring (BetterStack/UptimeRobot) with alerts to the owner on WhatsApp/Telegram.
- **Backups:** confirm Neon PITR (7 days minimum), plus a nightly `pg_dump` to R2 through a GitHub Action with 30-day retention. Write the restore runbook in `docs/RUNBOOK.md` and test it once.

**P1-3 Bill totals engine** (`lib/billing/totals.ts`; pure functions with exhaustive unit tests, shared by server, web POS and offline desktop)
- **Functions:**
  - `computeLine({ unitPrice, qtyMilli, lineDiscount })` → line total (paise, rounded half-up per line)
  - `computeBill(lines, billDiscount, roundOffMode)` → subtotal, discounts, round-off, payable, MRP savings ("You saved ₹X")
  - `computeChange({ payable, tendered })` and `suggestChangeNotes(change, denominations)` (see P2-A6)
- Bill discount is apportioned pro-rata across lines (needed so returns refund the right amount per item).
- **Round-off:** to the nearest rupee, recorded on `Order.roundOff`.
- **AC:** golden tests against 20 hand-computed bills: loose qty (0.375 kg), line + bill discount, round-off up and down, returns of a discounted line. Totals must match to the paisa.

**P1-4 Document numbering** (`lib/docs/series.ts`)
- **Functions:**
  - `nextNumber(tx, key)`: FY derived from IST date (Apr–Mar), using `UPDATE "DocumentSeries" SET next = next + 1 ... RETURNING`. Upsert on the first call of the FY.
  - `reserveBlock(tx, key, size)` for offline terminals.
- **AC:** 500 concurrent calls produce 500 unique, contiguous numbers, and a rollback in a test does not consume a number.

**P1-5 Party ledger + cash book services** (`lib/accounts/partyLedger.ts`, `lib/accounts/cashbook.ts`)
- **Party ledger:** `postEntry(tx, { partyId, type, debit, credit, ref })` updates `Party.balance` atomically (conditional on `creditLimit` for credit sales) and writes `balanceAfter`.
- **Cash book:** `postCash(tx, { account, direction, amount, type, category?, paidTo?, ref, shiftId?, actorId })`. Every flow that moves money calls it inside the same transaction as the business write (sale, refund, purchase payment, khata collection, petty payout…). `getBalance(account, at?)` and `getCashflow(from, to)` read from it.
- **AC:**
  - a concurrency test with 50 parallel entries leaves the party balance equal to the sum of entries;
  - for a test day, cash-drawer closing = opening + Σ IN − Σ OUT, and equals the shift's expected cash.

---

## Phase 2: POS that beats Vyapar at the counter — **Weeks 3–5**

`depends: P1-1, P1-3, P1-4, P1-5.` Workstreams A–E run in parallel; F depends on A.

### A. Billing engine (server + UI)
**P2-A1 New sale API** (`app/api/admin/pos/sales/route.ts`; keep the old route as a proxy for one release)
- **Payload:** `{ idempotencyKey, terminalId, shiftId, partyId?, lines: [{ productId, barcodeId?, batchId?, qtyMilli, unitPrice?, lineDiscount? }], billDiscount?, payments: [{ method, amount, tenderedAmount?, reference? }], notes? }`.
- **Server:**
  - Recomputes prices from the DB. Price override is allowed only with `pos.price_override`, never above MRP, and the original price is logged to AuditLog.
  - Enforces discount permissions and a max-discount % setting.
  - Runs the bill totals engine (`lib/billing/totals.ts`).
  - Deducts stock (batch FEFO if `trackBatch`, expired batches rejected), records `costAtSale = avgCost`, and assigns the bill number.
  - Writes payments. **Split tender:** the sum of payments plus credit must equal the total. A `CREDIT` portion posts to the party ledger and requires a party; it respects the credit limit unless the user has `pos.credit_override`.
  - **Cash:** `tenderedAmount ≥ cash portion` is required; server computes and stores `changeGiven`. Posts cash-book IN on `CASH_DRAWER` for the cash portion and on `UPI` for UPI/card portions.
- **Response:** the full invoice DTO, used for printing.
- **AC:** integration tests for split tender (cash + UPI), partial credit, loose item at 0.375 kg, line and bill discount, a permission denied, idempotent replay, and a 409 on mismatched payload.

**P2-A2 POS UI rebuild** (`app/admin/pos/page.tsx`, which is 1068 lines; split it into `components/pos/*` with a `usePosCart` reducer store)

Keyboard-first, Vyapar-style:
- `F2` search, `F3` customer, `F4` qty, `F5` discount, `F6` hold, `F7` recall, `F8` return, `F9` pay, `F10` print last, `Esc` back.
- Digit + `*` sets qty (e.g. `3*` then scan).

Features:
- **Multiple held bills:** unlimited, persisted to IndexedDB or SQLite so they survive reloads, and shown as tabs.
- **Loose items:** qty dialog accepting kg/g with a quick-pick (250 g / 500 g / 1 kg). **Weighing-scale barcodes:** EAN-13 starting with a configurable prefix (e.g. `21`/`22`), with PLU + weight or price embedded. Parsed in `lib/pos/scaleBarcode.ts`.
- **Multiple barcodes per item:** scanning a box barcode adds 24 pcs. If the same code maps to several MRP batches, show a picker.
- **Cart controls:** line discount (% or ₹), bill discount, price override (permission-gated, capped at MRP), round-off shown, and "You saved ₹X vs MRP".
- **Customer panel:** search by phone or name. Shows outstanding balance and loyalty tokens, and quick-creates a party.
- **Payments panel:** split tender with a remaining-amount display; cash handling per P2-A6; a **UPI QR** for the exact amount (`upi://pay?pa=VPA&am=…&tn=BILLNO`; this is a plain UPI intent, no gateway needed) on the customer-facing screen and receipt; "mark as credit (udhaar)".
- **Status:** online/offline indicator that is real (P2-F), a pending-sync counter, and the shift badge.
- **AC:**
  - A 15-item bill can be completed in under 30 seconds using only the keyboard and scanner (scripted Playwright test).
  - Scan-to-line render takes under 50 ms with 10k products (use a `Map` for barcodes and a prebuilt search index such as `flexsearch` or `minisearch`).

**P2-A3 Returns, exchanges and credit notes**
- **What to build:**
  - Find an invoice by number, scan the receipt QR, or search a customer's bills.
  - Select lines and quantities to return; the server checks against `returnedQtyMilli`.
  - Refund via cash, UPI, khata credit or an exchange against a new sale.
  - Creates a `SALE_RETURN` order with return-series numbering, restocks via the ledger (or `DAMAGE_SHRINKAGE` if marked damaged), and posts the refund to the cash book (`SALE_REFUND` OUT) or party ledger.
  - Permission `pos.return`; a time window setting (e.g. 7 days).
- **AC:** you cannot return more than was sold, even with concurrent requests.

**P2-A4 Void / cancel bill**: same-shift void with `pos.void`, mandatory reason and AuditLog; reverses stock, payments, party ledger and cash book. Bill numbers are **never reused**; the void is marked on the document.

**P2-A5 POS UI fixes and polish** (`app/admin/pos/page.tsx`, `components/pos/*`; do this together with P2-A2)
- **Known issues to fix:**
  - "COUNTER 1" is hardcoded (`page.tsx:552`): show the real terminal name + logged-in cashier + shift time.
  - The "ONLINE" badge is static text (`page.tsx:556`): make it real (navigator + heartbeat) with a pending-sync count.
  - "Cash (1)…(4)" hotkey labels have no handlers: wire them or remove them.
  - The previous customer's name/phone carries into the next bill (`PaymentModal.tsx:41-48`): reset after every sale.
  - Empty cash-tendered field is treated as exact payment (`PaymentModal.tsx:37`): fixed by P2-A6.
  - Single held bill lost on reload: replaced by persistent multi-hold tabs (P2-A2).
  - Browser print always reports success (`lib/pos/usePrinter.ts`): surface real errors.
- **Layout (counter use, 1366×768 and 1920×1080 touch + keyboard):**
  - Left: search bar always focused, category chips, product grid with big tap targets (min 64 px), stock badge, MRP strikethrough.
  - Right (fixed width): cart with large qty steppers, line total, swipe/× to remove; sticky totals block (items count, total qty, savings, round-off, **PAYABLE** in huge tabular digits); primary **Pay (F9)** button.
  - Top bar: terminal, cashier, shift timer, online/sync status, held-bill tabs, quick buttons (Petty payout, Recent bills, Online orders with unread badge).
- **Feel:** dark high-contrast theme suited to shop lighting; tabular numerals for all money; no layout jump when items are added; scan feedback (beep + row flash); error toasts in Hindi + English for common errors ("Stock khatam", "Barcode nahi mila").
- **Language:** UI strings in a dictionary, with Hindi and English toggles.
- **AC:**
  - A new cashier can finish their first bill without training (hallway test with 3 people).
  - No UI action takes more than 100 ms on a ₹25k mini-PC.
  - Lighthouse/axe: no contrast failures on the POS screen.

**P2-A6 Cash tendered and change (e.g. customer gives ₹500 note)**
- **Flow:** on Pay → Cash, the cashier taps the note(s) the customer handed over: big buttons ₹2000/500/200/100/50/20/10 plus coins, each tap **adds** (₹500 + ₹100 = ₹600), plus "Exact" and a manual amount field. Tendered must be ≥ cash portion; the confirm button stays disabled until then.
- **Display:** a large "**Return change: ₹153**" panel. Below it, a suggested breakup using the drawer's denominations (₹100 ×1, ₹50 ×1, ₹2 ×1, ₹1 ×1), via `suggestChangeNotes`.
- **Short of change:** a "Customer ko ₹3 kam diya / round down" option lets the cashier give ₹150 instead of ₹153 and records the ₹3 as a `roundOff`-type discount (permission `pos.discount`, capped by a setting, e.g. ₹5). Optionally credit the difference to the customer's loyalty tokens or khata instead of losing it.
- **Saved:** `Order.cashTendered`, `Order.changeGiven`. The receipt prints "Cash received ₹500 / Change ₹153".
- **Mixed:** ₹500 cash for a ₹620 bill → remaining ₹120 goes to UPI in the same bill (split tender).
- **AC:** unit tests for change and note suggestions; you cannot confirm a cash bill with tendered < due; the shift's expected cash only counts the net (tendered − change).

**P2-A7 Petty cash payout (e.g. give someone ₹5–10 for tea, auto fare, loading help)**
- **Button** in the POS top bar: "Petty payout / Cash out" (hotkey `F11`).
- **Form:** amount (quick buttons ₹5/10/20/50/100), category (tea/snacks, auto/transport, labour/loading, cleaning, donation, delivery tip, misc; list editable in settings), "paid to" (free text, remembers recent names), note, optional photo of a bill.
- **Rules:**
  - Comes out of the current shift's cash drawer; posts a `CashbookEntry` `PETTY_PAYOUT` OUT with the shift ID.
  - Above `pettyPayoutMaxWithoutApproval` (default ₹50) it needs a manager PIN.
  - Can't pay out more than the drawer's expected cash.
  - Cashier can undo within 5 minutes (reversal entry, not a delete); after that only a manager can reverse.
- **Prints** a small payout slip on demand (date, amount, category, paid to, cashier) for the owner's file.
- **Shows** in: shift X/Z report (petty total by category), cash book, and the daily owner digest ("Aaj petty: ₹185 — chai ₹60, auto ₹80, labour ₹45").
- **Also covers:** "Cash IN" (owner adds change/float to the drawer) and "Bank deposit" (moving drawer cash to the bank), same screen with a direction toggle.
- **AC:** a ₹10 payout reduces the shift's expected cash by exactly ₹10 and appears in the cash book and Z-report; a ₹200 payout by a cashier is blocked without a manager PIN.

### B. Shift and cash management
**P2-B1** Shift open/close:
- **Open:** opening float with an optional denomination count.
- **Cash movements:** petty payouts, cash in, expenses and bank deposits during the shift (P2-A7), all from the cash book.
- **Close:** the cashier enters counted cash by denomination (₹500 × 12, ₹200 × 7…); the system computes expected cash (opening + net cash sales − cash refunds + cash in − petty − expenses − deposits) and the variance.
- **Z-report:** totals by tender (cash/UPI/card/credit), sales/returns/voids count, discount and round-off total, petty payouts by category, khata collected, top items. It prints on the thermal printer and is stored.
- **X-report:** a mid-shift snapshot.
- **Cashier switching:** PIN-based switching on the same terminal (`User.posPinHash`, 4–6 digits, bcrypt, lockout after 5 tries).
- **AC:** a sale cannot be made without an open shift; the manager sees all shifts with variance highlighted.

### C. Printing and hardware
**P2-C1 ESC/POS raw printing** in desktop (`desktop/src/escpos/`):
- Generate ESC/POS bytes (use `node-thermal-printer` or our own small encoder) and send them over the Windows spooler RAW datatype. This gives cut (`GS V`), a **cash drawer kick** (`ESC p 0 25 250`, only on cash payments), a QR (`GS ( k`), and a logo bitmap.
- Keep the GDI path as a fallback, selectable in settings.
- **One** receipt template source: `lib/pos/receiptModel.ts` produces a neutral block model, and renderers exist for HTML, GDI and ESC/POS. Delete the duplicated templates in `main.js`.
- **AC:** tested on the RETSOL RTP-81; the drawer opens on cash only.

**P2-C2 Receipt format** (thermal 58/80 mm, plus an A5 PDF for WhatsApp sharing):
- **Header:** store name/logo, address, phone, FSSAI no.
- **Body:** bill no/date/time, cashier, customer name/phone if given, lines (name, qty incl. loose "0.375 kg", rate, amount), MRP savings, line/bill discount, round-off, **total**, payment breakup (cash received / change, UPI, credit), khata balance after this bill (if credit customer), loyalty tokens earned.
- **Footer:** UPI QR (for unpaid/credit bills), return policy, "Thank you" line, all editable in settings.
- **AC:** printed sample attached to the PR for 58 mm and 80 mm.

**P2-C3 Barcode label printing** (`app/admin/labels`):
- Pick products and quantities, or "print labels for this purchase bill".
- Templates for 38×25 / 50×25 mm on TSC/TVS/Zebra label printers (TSPL/ZPL raw commands via desktop), with a PDF fallback for A4 sticker sheets (65-up).
- Uses `jsbarcode` (already installed) for EAN-13/Code128. Auto-generate internal EAN-13 barcodes (prefix `200`–`299`) for items without one.

**P2-C4 Customer-facing display** (optional): a second-window route `/pos/display`, synced over BroadcastChannel, showing cart lines, total and the UPI QR. Cheap win; tier-2 customers love seeing the QR big.

### D. Khata (udhaar) and parties
**P2-D1 Parties UI** (`app/admin/parties`):
- List with search and balances (to receive / to pay), plus a party detail page with the ledger statement, bills and payments.
- Record "payment in" (cash, UPI, cheque) against outstanding bills.
- PDF statement for a date range.
- **WhatsApp reminder** deep link `https://wa.me/91XXXXXXXXXX?text=...` with the balance and a UPI payment link (no API cost). Later, the WhatsApp Business API via Interakt/AiSensy.
- **AC:** the ledger balance always equals Σ(entries); a reconciliation script exists in `scripts/`.

**P2-D2 Link app users ↔ parties**: when a POS customer's phone matches an app `User`, link them. Loyalty tokens earned on POS bills are optional and setting-driven (an omnichannel advantage Vyapar does not have).

### E. Performance for the counter
**P2-E1** POS catalog sync:
- `GET /api/admin/pos/catalog?since=<ts>` returns changed products, barcodes, batches and prices (delta sync), compressed, every 60 s plus on focus.
- Stock pushes go over SSE (`/api/admin/pos/stream`) or poll every 15 s, so online orders reflect at the counter.
- **AC:** a cold load of 10k products takes under 2 s on a 10 Mbps link; a delta takes under 200 ms.

### F. Offline-first desktop POS (the "crazy" part) — `depends: P2-A1, P2-A2`
**P2-F1 Bundle the POS into Electron** instead of loading the remote Vercel URL:
- Build the POS as a static/Vite or Next export bundle shipped inside the app; auto-update via `electron-updater` (already present).
- Talk to the cloud over HTTPS with a terminal token (a `Terminal` registered by an admin via a one-time pairing code).

**P2-F2 Local SQLite** (better-sqlite3 in the main process, exposed through narrow IPC):
- **Tables:** `products`, `barcodes`, `batches`, `parties` (balances), `settings`, `held_bills`, `outbox` (sales, returns, cash movements, shift events), `invoice_block`.
- **Sync engine** (`desktop/src/sync/`):
  - pull deltas
  - push outbox FIFO with idempotency keys and exponential backoff
  - conflict policy: server wins for catalog; sales are append-only, so no conflicts
- **Offline invoice numbers:** use the reserved block; reserve the next block when 50 numbers remain.
- **Offline credit limit:** checked against the last-synced balance (a warning, not a hard block).
- **AC:**
  - Unplug the network, make 50 sales including split tender and loose items, plug back in, and all 50 sync with correct stock and ledger, with no duplicates even if the app is killed mid-sync.
  - A chaos test script exists in `desktop/test/offline.spec.js`.

**P2-F3 Local network fallback** (stretch): with two counters, one desktop acts as LAN hub so counters share held bills and stock while the internet is down.

---

## Phase 3: Inventory and purchasing (Vyapar parity +) — **Weeks 4–6** (parallel with Phase 2 after P1)

**P3-1 Purchase entry** (`app/admin/purchases`):
- **Form:** supplier, supplier bill no/date, bill photo upload (for the CA), lines found by scan or search with qty, free qty, landed purchase rate (as per bill, tax included), discount %, batch/expiry/MRP; other charges (freight); round-off. The total must match the supplier's bill total.
- **Posting:**
  - Writes `RESTOCK_PURCHASE` movements and updates `avgCost` (weighted average: `(oldQty*oldAvg + inQty*rate)/(oldQty+inQty)`).
  - Updates `costPrice`.
  - Posts to the supplier ledger (credit); any payment made now posts to the cash book (`PURCHASE_PAYMENT` OUT from drawer, UPI or bank).
  - Offers to update the selling price or MRP when the new MRP differs, and to print labels.
- Also: purchase returns (debit note), and drafts saved before posting.
- **AC:** avgCost math is unit tested; posting is idempotent.

**P3-2 Purchase orders + reorder suggestions**:
- "Low stock → suggested PO" groups by each item's preferred supplier, using `reorderLevel` and `reorderQty` (or the average daily sales × lead days).
- The PO is shared to the supplier as PDF/WhatsApp.
- Receiving a PO turns it into a purchase bill.

**P3-3 Stock take / physical audit**:
- Create an audit session (all items, or a category or rack), then count with handheld barcode scanning. The mobile app gets a **staff mode** with the camera scanner (reuses `Mobile-app/app/scanner.tsx`).
- The review screen shows system qty, counted qty and variance in ₹ (at avgCost); applying it posts `MANUAL_ADJUSTMENT` movements in bulk.
- Sales during the audit are handled by snapshotting the system qty at count time per item.

**P3-4 Batch and expiry**:
- FEFO deduction for `trackBatch` items.
- An **expiry dashboard**: expiring in 7/30/60 days, already expired (with value), and a "mark as damaged / return to supplier" action.
- Daily cron: alert the owner.

**P3-5 Item master upgrades**:
- Product form gets cost, wholesale price, alternate units, multiple barcodes, loose toggle, rack/location, and preferred supplier.
- **Bulk edit grid:** spreadsheet-like, for price, MRP, cost and reorder levels across 100s of items, with every change audit-logged.
- Excel import/export extended to all new columns (`docs/EXCEL_IMPORT_SPEC.md` v2), so we can **import directly from a Vyapar/Marg/Busy item export** (alias mapping already exists in `lib/inventory/parser.ts`; extend it). This is the migration path for the client.

**P3-6 Stock transfer/opening stock**: opening stock with cost on go-live day, and the `storeId` model ready for a second branch.

---

## Phase 4: Reports and accounting (the owner's favourite part) — **Weeks 5–7**

All reports:
- date-range filter (IST)
- server-side aggregation via SQL views or `prisma.$queryRaw` with proper indexes
- export to **Excel (xlsx, already installed)** and **PDF**
- printable on thermal when short

Put the shared report framework in `lib/reports/` (one query and a column definition give table + xlsx + pdf).

| ID | Report | Notes |
|---|---|---|
| P4-0 | **Cash book + Cashflow statement** (top priority) | **Cash book:** per account (drawer, UPI, bank, owner), every entry with running balance, filter by type/category/cashier. **Cashflow statement** for any date range: opening balance → inflows (sales cash, sales UPI, khata collected, cash in) → outflows (purchase/supplier payments, expenses, petty payouts by category, refunds, owner withdrawals) → closing balance, per account and combined. Daily / weekly / monthly views, xlsx + PDF |
| P4-1 | Sales summary / Day book | All vouchers of the day: sales, returns, purchases, payments in/out, expenses, petty payouts |
| P4-2 | Item-wise sales and profit | qty, revenue, cost (`costAtSale`), gross profit, margin %; sortable; "dead stock" (no sale in N days) |
| P4-3 | Category / brand-wise | Same metrics grouped |
| P4-4 | Cashier / shift / terminal | Sales, voids, discounts given, cash variance; fraud signals (high voids or discounts) |
| P4-5 | Stock summary and valuation | Qty and value at avgCost and at MRP; low stock; negative stock |
| P4-6 | Stock ledger per item | Every movement with running balance (the ledger already exists; add cursor pagination and date filter) |
| P4-7 | Party statement / outstanding | Receivables ageing (0–30, 31–60, 61–90, 90+), payables |
| P4-8 | **CA export pack** | One click, monthly: sales register (bill no, date, customer, total, payment mode), returns register, purchase register (supplier, bill no, date, total, bill photo links), expense register. Excel only. The CA does all GST work from this |
| P4-10 | Expense / petty report and **P&L** | Expenses and petty payouts by category; P&L = Sales − COGS − expenses, monthly |
| P4-11 | Payment-mode reconciliation | Cash vs UPI vs card per day, for matching against the bank/UPI settlement (UPI app statement import as CSV, stretch) |
| P4-12 | Owner dashboard v2 | Today vs yesterday vs same day last week; hourly sales heatmap; top 10 items; gross profit today; cash in drawer per open shift; receivables; low stock and expiry counts. All server-computed; delete the localStorage-derived "month revenue" |

**P4-13 Daily owner digest**: a cron at 22:30 IST sends a WhatsApp or email summary (sales, profit, cash in drawer vs counted, petty payouts by category, expenses, low stock, expiring items, top outstanding parties).

---

## Phase 5: Customer app and online orders, production grade — **Weeks 6–8** (parallel)

**P5-1 Online payments: DEFERRED.** No payment gateway for now; app orders stay COD. The rider marks cash or UPI (scanned to the store's QR) on delivery (P5-5), which posts to the cash book. Revisit Razorpay later if prepaid demand appears.

**P5-2 Push notifications**:
- FCM through `expo-notifications`. A `DeviceToken` table; push on every status change; marketing push (opt-in) from admin.
- **Admin side:** new-order alert sound plus desktop notification in POS/admin (SSE), so the counter never misses an app order.

**P5-3 Server-side addresses for mobile**: `/api/user/addresses` accepts the mobile bearer token; the app syncs.

**P5-4 Catalog performance**:
- `/api/products` paginated with cursor; category and search endpoints; `Cache-Control: s-maxage=60, stale-while-revalidate=300` plus Next `revalidateTag('catalog')` on admin edits.
- Search uses `pg_trgm` plus Hinglish synonyms (`aata→atta`, `chini→sugar`, `doodh→milk`) in a synonyms table.
- Mobile: React Query with persisted cache, plus image CDN sizing via R2 + Cloudflare Images.

**P5-5 Fulfilment workflow**:
- **Pick list:** an online order gets a "pick list" view sorted by rack. The packer scans each item to confirm, which catches wrong items. Item substitution or out-of-stock requires customer consent (push or call); the total is re-computed.
- **Delivery:** a `Rider` role, a delivery assignment, a simple rider view in the mobile app (staff mode) with the order list, call customer, navigate (Google Maps intent), and mark delivered with COD collected (cash, or UPI to the store QR). That creates a `Payment` row (fixes the current gap); cash adds to the rider's cash-to-deposit, UPI posts straight to the cash book's `UPI` account.
- **COD reconciliation:** the rider hands cash to the counter, which posts `RIDER_COD_DEPOSIT` IN to the drawer for the shift. Report shows each rider's collected vs deposited.
- **AC:** an online order goes from placed to delivered with a full audit trail and cash reconciliation.

**P5-6 Mobile hardening**: token in `expo-secure-store`; Sentry; Play Store-ready (privacy policy, data safety form); a force-update gate via `/api/config` `minAppVersion`; analytics (PostHog free tier: funnel of app open → add to cart → order).

**P5-7 Retention features** (tier-2 specific):
- "Monthly kirana list": save a list and one-tap reorder (reorder exists; extend it to saved lists).
- Scheduled delivery slots.
- Loyalty tokens shown on POS receipts too.
- WhatsApp order share.

---

## Phase 6: Quality, load and go-live — **Weeks 8–9**

**P6-1 Load test** (k6 scripts in `tests/load/`):
- **Scenarios:** a peak of 300 bills per hour across 2 counters plus 50 concurrent app users browsing plus 20 orders in 5 minutes. Run against staging (Neon branch).
- **SLOs:** POS sale API p95 under 400 ms; catalog p95 under 200 ms (cached); zero stock or ledger drift.
- Run the drift checker script `scripts/reconcile.ts` after the load test (Σ movements = stockMilli; Σ ledger = party balance; Σ payments = order totals; Σ cash-book entries per shift = shift expected cash).

**P6-2 E2E tests** (Playwright): POS keyboard bill, split tender, return, shift close, purchase posting, ₹500-note change + petty payout reflected in the cash book, the CA export pack, and online checkout through delivery.

**P6-3 Nightly integrity job**: runs `reconcile.ts` in prod at 03:00 IST and alerts on any drift.

**P6-4 Data migration/go-live runbook** (`docs/GO_LIVE.md`):
1. Import the item master from the client's current Vyapar export (P3-5).
2. Opening stock count (P3-3 audit).
3. Opening party balances (khata).
4. Train cashiers (1-page keyboard cheat-sheet, printed).
5. **Run in parallel with the old system for 3 days.**
6. Cut over.
7. Rollback plan.

**P6-5 Hardware checklist**:
- 2× Windows mini-PC counters, RETSOL RTP-81 receipt printer, cash drawer (RJ11 to printer)
- 2D barcode scanner (for UPI QR / receipt QR returns)
- TSC TE244 label printer, weighing scale with a barcode label printer for loose items
- Customer display (cheap second monitor)
- UPS (important in tier-2 power cuts)
- 4G dongle as backup internet

---

## Agent execution guide

**How to hand off a task:** give the agent this file plus the task ID. Each agent must:
1. Read the task, the files listed, and `docs/DATA_MODEL.md` and `docs/CONTRIBUTING.md`.
2. Work on a branch `feat/<task-id>-<slug>`, one PR per task ID (P1-1 may be large; that's OK).
3. Add unit and integration tests covering every AC; CI must pass.
4. Update the relevant docs (`DATA_MODEL.md`, `ADMIN_GUIDE.md`, `CHANGELOG.md`).
5. Never write `stockQty`/`stockMilli` or `Party.balance` outside the ledger services. Never move money without a `CashbookEntry` via `lib/accounts/cashbook.ts`. Never compute bill totals outside `lib/billing/totals.ts`. Never generate bill numbers outside `lib/docs/series.ts`. No GST/tax logic anywhere (out of scope).
6. Money in paise, qty in milli-units, dates stored UTC and displayed IST, FY by IST.

**Parallelism map:**
```
Week 1   P0-1..P0-10 (10 agents in parallel)
Week 2   P1-1 (1 agent, blocker) ‖ P1-2 ‖ P1-3 ‖ P1-4 ‖ P1-5   (P1-3/4/5 code against the planned schema; they merge after P1-1)
Week 3-5 A1→(A2+A5)→A3/A4 ‖ A6 ‖ A7 ‖ B1 ‖ C1→C2 ‖ C3 ‖ D1→D2 ‖ E1 ‖ P3-1..P3-6
Week 5-7 F1→F2 ‖ P4-* (report framework first, P4-0 cash book next, then the rest in parallel)
Week 6-8 P5-2..P5-7 (P5-1 deferred)
Week 8-9 P6-*
```

**Definition of "industry ready" (exit criteria):**
- [ ] Zero open S/D issues from §0; gitleaks clean; secrets rotated.
- [ ] Cash book + cashflow statement match the counted drawer for 7 consecutive days; petty payouts and change are all accounted for.
- [ ] CA export pack accepted by the store's CA for one month.
- [ ] POS survives 1 hour offline with 100+ bills and syncs with zero drift.
- [ ] A 15-item keyboard bill takes under 30 s; scan-to-line under 50 ms at 10k SKUs.
- [ ] Shift close with denomination count and Z-report; khata with WhatsApp reminders.
- [ ] Purchases update avgCost; item-wise profit report correct against a hand-checked sample.
- [ ] Load test meets SLOs; nightly reconcile is green for 7 consecutive days.
- [ ] Sentry, uptime alerts and backups verified (one restore drill done).
- [ ] App: push notifications live, rider COD reconciliation live, no IDOR (pen-test checklist in `docs/SECURITY.md` passed).

**Where we beat Vyapar after this:**
- Our own branded delivery app with live shared stock.
- Loyalty across app and counter.
- Rider COD reconciliation.
- Picking with scan verification.
- Daily WhatsApp owner digest.
- Weighing-scale barcode support.
- Customer UPI QR display.
- Note-tap change calculator with denomination breakup, and tracked petty payouts.
- Fully offline counters that sync to the cloud.
