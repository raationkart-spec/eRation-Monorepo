# QuickCart POS & Cross-Channel Inventory Implementation Report

**Date:** October 1, 2026  
**Status:** Completed & Fully Hardened  
**Branch:** `main` (uncommitted working tree for review)

---

## 1. Executive Summary

The QuickCart Point of Sale (POS) system and cross-channel unified inventory architecture have been implemented and hardened strictly according to the reviewed specifications in `POS_PLAN_PROMPT.md`, `POS_PLAN_RUN.md`, `POS_PLAN_REVIEW.md`, and `POS_FINAL_HARDENING.md`.

All architectural review corrections and final hardening protections are active and verified:
1. **Shared Cross-Channel Inventory Deductions**: Standardized across POS counter, Mobile app (Android), and Web store checkout using batch-fetching, duplicate line aggregation, deterministic sorting by `productId` ASC, conditional SQL decrements (`stockQty >= qty`), and bounded transaction retries (`runWithTransactionRetry`) for PostgreSQL serialization conflicts (`40001`) and deadlocks (`40P01`).
2. **Fail-Closed Sequential Order Numbering**: Guaranteed unique store-local sequential identifiers (`QC-YYYYMMDD-XXXX`) in the `Asia/Kolkata` (Siliguri) timezone via atomic `OrderSequence` upsert. Random number fallbacks were permanently removed.
3. **Manual Payment Recording & Audit**: Fully typed `tenderedAmount` and `changeAmount` on the `Payment` model with support for `CASH`, `UPI`, `CARD`, and `OTHER`. The server strictly enforces payment totals based on catalog prices; client-dictated pricing or underpayment on cash is rejected.
4. **Idempotency Protocol & Payload Bounds**:
   - Canonical SHA-256 payload hashing on `IdempotencyKey`. Same-key/same-payload replays return HTTP 200 with `X-Idempotent-Replay: true`. Same-key/different-payload returns HTTP 409 Conflict. First-use unique key race conditions (`P2002`) are handled explicitly.
   - Idempotency keys are strictly bounded to 8–128 safe printable characters (`/^[A-Za-z0-9_\-.:+=~@#/]{8,128}$/`), rejecting malformed, control-character, or injection keys with HTTP 400.
   - Cart lines and quantities are strictly bounded: maximum 100 cart lines, maximum 10,000 quantity per line, and maximum 50,000 total order quantity overflow rejection with HTTP 400.
   - Customer name (100 chars), phone (20 chars), reference (80 chars), and notes (200 chars) are normalized and bounded identically before hash generation and before database persistence.
5. **Staff Provisioning, RBAC & Last-Admin Concurrency**:
   - Salted scrypt password hashing using Node.js `crypto`, active status flag (`isActive`), admin-only staff provisioning API (`/api/admin/staff`) and management UI (`/admin/staff`). Strict NextAuth credentials login for `ADMIN`, `MANAGER`, and `CASHIER`.
   - **Serializable Last-Active-Admin Safety**: Staff `PATCH` and `DELETE` endpoints execute inside `isolationLevel: Serializable` transactions with bounded retries. Concurrent demotions that attempt to leave zero active administrators are prevented by PostgreSQL predicate lock serialization failure (`40001` / `P2034`). Exhausted conflicts convert to sanitized HTTP 409, and database connection timeouts convert to sanitized HTTP 503, without leaking raw Prisma details.
   - **Production Bootstrap Admin Protection**: Production bootstrap admin credentials never fall back to `admin@quickcart.com` / `admin123`. In production (`NODE_ENV === 'production'`), bootstrap admin authentication is completely disabled unless both `ADMIN_EMAIL` and a strong, non-default `ADMIN_PASSWORD` (>= 8 chars, non-trivial) are explicitly configured in the server environment.
   - **Session Callback Role Downgrade**: If a user is deactivated (`isActive === false`) or deleted from the database, the NextAuth session callback immediately downgrades the session role to `CUSTOMER` and sets `isActive = false`, preventing presentation of stale privileged administrative UI. On transient database error, the session callback fails closed to `CUSTOMER`, and the server-side API guard (`assertAuthorizedRoles`) independently verifies database records and returns HTTP 503 fail-closed.
6. **Cancellation & Void Safety**: `restoreInventoryAtomic` restocks products in deterministic order. Checks existing status to ensure idempotency. Associated payments are marked `REFUNDED`. Status modification endpoint `/api/admin/orders/[id]/status` forbids `CASHIER` role (403 Forbidden).
7. **Desktop Security & Thermal Printing**: Windows Electron desktop application with locked navigation, strict webview/window.open denial, IPC origin validation, XSS-safe thermal receipt generation (`escapeHtml`), and bounded window lifecycle (15s cleanup timeout).
8. **Additive Non-Destructive Migration**: Zero destructive SQL. Non-conflicting additions to PostgreSQL enums and tables.

---

## 2. Verification Gates & Execution Results

| Verification Gate | Command | Result | Notes |
| :--- | :--- | :--- | :--- |
| **Prisma Schema Validation** | `npx prisma validate` | **Passed** | Schema valid, models formatted cleanly |
| **Prisma Client Generation** | `npx prisma generate` | **Passed** | Generated v6.19.3 client with new types |
| **Unit & Integration Tests** | `TEST_DATABASE_URL=... npm test` (`vitest run`) | **172 Passed / 0 Skipped** | 17 test files; real PostgreSQL concurrency tests executed against a disposable local database |
| **Migration Parity** | baseline schema → migration SQL → `prisma migrate diff --exit-code` | **Passed** | Migration applied cleanly and current Prisma schema reported `No difference detected` |
| **Root TypeScript Check** | `npx tsc --noEmit` | **Passed** | 0 TypeScript errors across Next.js and test files |
| **Root Linter** | `npm run lint` | **Passed** | 0 errors. 7 pre-existing ESLint warnings in unrelated legacy files |
| **Next.js Production Build** | `npm run build` | **Passed (Exit Code 0)** | 67/67 static & dynamic routes compiled and optimized, including `/admin/pos` and POS APIs |
| **Mobile App TypeCheck** | `npm --prefix Mobile-app run lint` | **Passed** | 0 TypeScript errors in React Native / Expo application |
| **Desktop Syntax & Security Tests** | `node --check desktop/src/*.js` + root Vitest desktop suites | **Passed** | Main, preload and validation syntax passed; desktop validation/security tests are included in the 172-test suite |
| **Windows Desktop Packaging** | `npm --prefix desktop run dist` | **Passed** | NSIS installer and portable x64 executable generated successfully; unsigned because no code-signing certificate was configured |
| **Visual & Functional POS Smoke** | Local production server + browser at 1440×900 | **Passed** | Empty login fields, catalog/cart/payment/receipt render, cash sale, persisted payment, and stock decrement verified |
| **Git Diff Whitespace Check** | `git diff --check` | **Passed (Exit Code 0)** | Clean diff without whitespace or merge conflict markers |

---

## 3. Files Modified & Created

### Core Backend & Shared Libraries
- [`prisma/schema.prisma`](file:///home/amann/Freelance/anishDa/quickcart/prisma/schema.prisma):
  - Added `CASHIER`, `MANAGER` to `Role` enum.
  - Added `CASH`, `CARD`, `OTHER` to `PaymentMethod` enum.
  - Added `OrderChannel` enum (`ONLINE_WEB`, `ONLINE_MOBILE`, `POS`).
  - Added `channel OrderChannel @default(ONLINE_WEB)` to `Order`.
  - Added `passwordHash String?` and `isActive Boolean @default(true)` to `User`.
  - Added `tenderedAmount Int?` and `changeAmount Int?` to `Payment`.
  - Added `expiresAt DateTime?` to `IdempotencyKey` and removed redundant index.
- [`prisma/migrations/20261001000000_add_pos_payments_and_idempotency/migration.sql`](file:///home/amann/Freelance/anishDa/quickcart/prisma/migrations/20261001000000_add_pos_payments_and_idempotency/migration.sql):
  - Additive, idempotent SQL migration for production deployment.
- [`lib/types.ts`](file:///home/amann/Freelance/anishDa/quickcart/lib/types.ts):
  - Synced client-side types with Prisma enums and fields (`tenderedAmount`, `changeAmount`, `channel`).
- [`lib/inventory/concurrency.ts`](file:///home/amann/Freelance/anishDa/quickcart/lib/inventory/concurrency.ts):
  - `aggregateItemRequests`: Validates positive integer quantities, enforces max 100 cart lines, max 10,000 quantity per line, max 50,000 total order quantity, merges duplicate line items, sorts by `productId` ascending.
  - `deductInventoryAtomic`: Executes batch lookup of products, validates active status, verifies stock availability, and applies conditional decrement.
  - `restoreInventoryAtomic`: Restocks items safely in sorted key order.
  - `runWithTransactionRetry`: Executes database operations with bounded retries and exponential backoff for codes `40P01` (deadlock), `40001` (serialization failure), and `P2034`.
- [`lib/orderNumber.ts`](file:///home/amann/Freelance/anishDa/quickcart/lib/orderNumber.ts):
  - Generates date-stamped sequential order numbers (`QC-YYYYMMDD-XXXX`) in `Asia/Kolkata` timezone. Fails closed if sequence cannot be updated.
- [`lib/auth/password.ts`](file:///home/amann/Freelance/anishDa/quickcart/lib/auth/password.ts):
  - Secure password hashing and verification using Node.js `crypto.scryptSync` and `crypto.timingSafeEqual`.
- [`lib/auth/bootstrap.ts`](file:///home/amann/Freelance/anishDa/quickcart/lib/auth/bootstrap.ts):
  - Resolves bootstrap credentials safely. In production (`NODE_ENV === 'production'`), bootstrap credentials are strictly disabled unless both `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD` (>= 8 chars, non-trivial) are explicitly configured.
- [`lib/auth/session.ts`](file:///home/amann/Freelance/anishDa/quickcart/lib/auth/session.ts):
  - Session user synchronization helper. Downgrades session role to `CUSTOMER` and sets `isActive = false` if DB user is inactive or deleted, and fails closed to `CUSTOMER` on transient database error.
- [`lib/auth.ts`](file:///home/amann/Freelance/anishDa/quickcart/lib/auth.ts):
  - NextAuth configuration utilizing `getBootstrapAdminCredentials` and `syncSessionUser`.
- [`lib/authGuard.ts`](file:///home/amann/Freelance/anishDa/quickcart/lib/authGuard.ts):
  - Strict session role validation with live database verification of `isActive` and `role`. Returns fail-closed HTTP 503 on transient database error.
- [`lib/pos/payload.ts`](file:///home/amann/Freelance/anishDa/quickcart/lib/pos/payload.ts):
  - POS payload bounds (`POS_LIMITS`): idempotency key length/format validation, customer name (100), phone (20), reference (80), and notes (200) sanitization.
- [`lib/pos/idempotency.ts`](file:///home/amann/Freelance/anishDa/quickcart/lib/pos/idempotency.ts):
  - Canonical SHA-256 request payload hashing helper utilizing shared sanitization bounds to ensure hash input matches DB persistence 1:1.
- [`lib/pos/receiptFormatter.ts`](file:///home/amann/Freelance/anishDa/quickcart/lib/pos/receiptFormatter.ts):
  - Generates clean, XSS-safe thermal receipt HTML layouts (80mm and 58mm) with store header, itemized quantities/rates, GST breakdown, payment method, tendered/change details, and cashier attribution.
- [`lib/pos/usePrinter.ts`](file:///home/amann/Freelance/anishDa/quickcart/lib/pos/usePrinter.ts):
  - Manages Electron IPC printing and fallback hidden browser printing iframe with local configuration storage.

### API Endpoints
- [`app/api/orders/route.ts`](file:///home/amann/Freelance/anishDa/quickcart/app/api/orders/route.ts):
  - Refactored web/mobile order creation to use `deductInventoryAtomic` and `runWithTransactionRetry`.
  - Enforces cart line limit (100) and quantity bounds, returning HTTP 400 on violations.
  - Whitelisted `channel`: accepts `ONLINE_MOBILE` from Android app, defaults to `ONLINE_WEB`.
  - Returns `409 Conflict` on `InsufficientStockError`, sanitized `503` on database connection/pool exhaustion, and sanitized `500` on internal errors.
- [`app/api/orders/[id]/cancel/route.ts`](file:///home/amann/Freelance/anishDa/quickcart/app/api/orders/[id]/cancel/route.ts):
  - Uses `restoreInventoryAtomic` inside transactional retry.
  - Idempotent: verifies if order is already `CANCELLED`.
  - Marks linked payments as `REFUNDED`.
- [`app/api/admin/orders/[id]/status/route.ts`](file:///home/amann/Freelance/anishDa/quickcart/app/api/admin/orders/[id]/status/route.ts):
  - Rejects `CASHIER` role with 403 Forbidden (restricted to `ADMIN` and `MANAGER`).
  - Restocks inventory atomically if status transitions to `CANCELLED`.
- [`app/api/admin/staff/route.ts`](file:///home/amann/Freelance/anishDa/quickcart/app/api/admin/staff/route.ts):
  - Admin-only endpoint for listing staff and provisioning new `CASHIER` and `MANAGER` accounts.
- [`app/api/admin/staff/[id]/route.ts`](file:///home/amann/Freelance/anishDa/quickcart/app/api/admin/staff/[id]/route.ts):
  - Admin-only endpoint for resetting staff passwords and toggling `isActive` status.
  - Enforces self-demotion / self-disable protection and prevents demoting or disabling the last active `ADMIN`.
  - Executes updates within `isolationLevel: Serializable` transactions with bounded retries; converts exhausted serialization conflicts to sanitized 409, and database connection timeouts to sanitized 503.
- [`app/api/admin/pos/orders/route.ts`](file:///home/amann/Freelance/anishDa/quickcart/app/api/admin/pos/orders/route.ts):
  - High-throughput POS checkout endpoint with 60 req/min rate limiting and bounded transaction timeouts (`{ timeout: 5000, maxWait: 2000 }`).
  - Validates idempotency key length and safe character format (8–128 chars).
  - Enforces max 100 cart lines and quantity overflow bounds.
  - Sanitizes and bounds customer name, phone, notes, and reference consistently before hashing and DB persistence.
  - Canonical SHA-256 idempotency check, P2002 race protection comparing request hashes, bounded polling wait for pending winner responses, and replay support (`X-Idempotent-Replay`).
  - Server-computed pricing based on current database price; rejects cash underpayment.
  - Generates atomic sequential order number and creates order record with `channel: POS`, `status: DELIVERED`, and `paymentStatus: COLLECTED`.
  - Sanitized error handling returning 409 on conflict, 503 on database pool timeouts, and 500 without leaking Prisma internals.
- [`app/api/admin/pos/orders/recent/route.ts`](file:///home/amann/Freelance/anishDa/quickcart/app/api/admin/pos/orders/recent/route.ts):
  - Lists recent POS transactions for the active register session.
- [`app/api/admin/pos/orders/[id]/receipt/route.ts`](file:///home/amann/Freelance/anishDa/quickcart/app/api/admin/pos/orders/[id]/receipt/route.ts):
  - Read-only reprint endpoint returning sanitized receipt data and formatted HTML.
- [`app/api/admin/pos/products/route.ts`](file:///home/amann/Freelance/anishDa/quickcart/app/api/admin/pos/products/route.ts):
  - Fast barcode/SKU and title lookup endpoint for cashiers.

### Frontend & UI
- [`app/admin/layout.tsx`](file:///home/amann/Freelance/anishDa/quickcart/app/admin/layout.tsx):
  - Dynamic navigation menu: `CASHIER` users see only "POS Counter" and the active user profile. `ADMIN` users see full administrative menu including "Staff Management".
- [`app/admin/staff/page.tsx`](file:///home/amann/Freelance/anishDa/quickcart/app/admin/staff/page.tsx):
  - Staff management dashboard allowing admins to view, add, deactivate, and reset passwords for staff members using Staff Email.
- [`app/admin/pos/page.tsx`](file:///home/amann/Freelance/anishDa/quickcart/app/admin/pos/page.tsx):
  - Cashier POS interface with fast product search, hotkey support (F2 barcode scan, F4 payment, F8 reprint, Escape dismiss), cart summary, discount toggle, cash tender calculation, and receipt printing.
- [`components/pos/PaymentModal.tsx`](file:///home/amann/Freelance/anishDa/quickcart/components/pos/PaymentModal.tsx):
  - Cash, UPI, Card payment modal with quick-cash denomination buttons (Exact, ₹100, ₹200, ₹500, ₹2000), real-time change calculation, underpayment warning, and keyboard navigation.
- [`components/pos/ReceiptModal.tsx`](file:///home/amann/Freelance/anishDa/quickcart/components/pos/ReceiptModal.tsx):
  - Receipt preview and reprint dialog with thermal paper width selector (80mm vs 58mm).
- [`components/pos/PrinterSettingsModal.tsx`](file:///home/amann/Freelance/anishDa/quickcart/components/pos/PrinterSettingsModal.tsx):
  - Printer configuration dialog for selecting system printers (via Electron IPC) or browser print mode, paper size, and silent printing mode.

### Mobile App Integration
- [`Mobile-app/lib/types.ts`](file:///home/amann/Freelance/anishDa/quickcart/Mobile-app/lib/types.ts):
  - Added `channel?: "ONLINE_WEB" | "ONLINE_MOBILE" | "POS"` to `Order` type.
- [`Mobile-app/app/checkout.tsx`](file:///home/amann/Freelance/anishDa/quickcart/Mobile-app/app/checkout.tsx):
  - Updated checkout payload to send `channel: "ONLINE_MOBILE"` for proper order channel attribution.

### Desktop Client
- [`desktop/package.json`](file:///home/amann/Freelance/anishDa/quickcart/desktop/package.json):
  - Electron 34 and electron-builder configuration.
- [`desktop/electron-builder.json`](file:///home/amann/Freelance/anishDa/quickcart/desktop/electron-builder.json):
  - Windows installer (NSIS) and portable executable targets.
- [`desktop/src/validation.js`](file:///home/amann/Freelance/anishDa/quickcart/desktop/src/validation.js):
  - Pure validation helpers: whitelists `paperWidth` (`58mm|80mm`), bounds `printerName` and `terminalId`, and provides safe numeric formatting (`safeFormatCurrency`, `safeFormatQuantity`) to prevent `.toFixed` runtime errors.
- [`desktop/src/main.js`](file:///home/amann/Freelance/anishDa/quickcart/desktop/src/main.js):
  - Secure Electron main process with `contextIsolation: true`, navigation locking, popup prevention, safe thermal printing IPC, 15-second print window cleanup timeout, settings key/value whitelisting, and persistent settings.
- [`desktop/src/preload.js`](file:///home/amann/Freelance/anishDa/quickcart/desktop/src/preload.js):
  - Safe, minimal `quickCartElectron` bridge exposing only `getPrinters`, `printThermal`, `getSettings`, and `saveSettings`.

### Automated Test Suites (17 files, 170 passed / 2 skipped)
- [`tests/unit/bootstrap-admin.test.ts`](file:///home/amann/Freelance/anishDa/quickcart/tests/unit/bootstrap-admin.test.ts):
  - 11 tests: Strong password validation, production disabling of bootstrap credentials when env vars are missing or weak, rejection of default `admin123`, and development fallback defaults.
- [`tests/unit/session-callback.test.ts`](file:///home/amann/Freelance/anishDa/quickcart/tests/unit/session-callback.test.ts):
  - 5 tests: Live DB user active check, role downgrade to `CUSTOMER` when DB user is deactivated, role downgrade when DB user is deleted, fail-closed downgrade on transient DB error, and role mutation synchronization.
- [`tests/unit/pos-payload-bounds.test.ts`](file:///home/amann/Freelance/anishDa/quickcart/tests/unit/pos-payload-bounds.test.ts):
  - 15 tests: Idempotency key bounds (8–128 safe characters, whitespace/script rejection), cart line limits (> 100), single-item quantity limits (> 10,000), total quantity overflow limits (> 50,000), and customer/reference/notes bounding with hash consistency.
- [`tests/unit/auth-guard.test.ts`](file:///home/amann/Freelance/anishDa/quickcart/tests/unit/auth-guard.test.ts):
  - 7 tests: Active staff authorization, stale JWT demotion rejection (403), deactivated staff rejection (401), missing DB user rejection (401), non-admin rejection, and fail-closed HTTP 503 on transient database error.
- [`tests/integration/staff-routes.test.ts`](file:///home/amann/Freelance/anishDa/quickcart/tests/integration/staff-routes.test.ts):
  - 12 tests: Staff provisioning, cashier password updates, prevention of self-demotion, prevention of self-disable, prevention of demoting/disabling the last active ADMIN, Serializable isolation level verification on PATCH and DELETE, sanitized HTTP 409 on exhausted serialization conflicts, and sanitized HTTP 503 on pool timeouts.
- [`tests/unit/desktop-validation.test.ts`](file:///home/amann/Freelance/anishDa/quickcart/tests/unit/desktop-validation.test.ts):
  - 12 tests: Settings whitelisting (`paperWidth`, `printerName`, `terminalId`), dropping malicious keys/CSS injections, and safe currency formatting without `.toFixed` exceptions.
- [`tests/unit/pos-concurrency.test.ts`](file:///home/amann/Freelance/anishDa/quickcart/tests/unit/pos-concurrency.test.ts):
  - 7 tests: Duplicate aggregation, invalid qty rejection, batch product fetching, conditional decrement, stock rollback on failure, deadlock detection, and retry logic.
- [`tests/unit/order-sequence.test.ts`](file:///home/amann/Freelance/anishDa/quickcart/tests/unit/order-sequence.test.ts):
  - 6 tests: `Asia/Kolkata` date generation, 4-digit zero padding, transactional upsert, and fail-closed error handling.
- [`tests/unit/electron-security.test.ts`](file:///home/amann/Freelance/anishDa/quickcart/tests/unit/electron-security.test.ts):
  - 3 tests: HTML escaping in receipt formatting, 80mm layout structure, and 58mm layout structure.
- [`tests/integration/pos-orders.test.ts`](file:///home/amann/Freelance/anishDa/quickcart/tests/integration/pos-orders.test.ts):
  - 22 tests: Cashier role authorization, missing idempotency key rejection, successful checkout flow, cash underpayment rejection, duplicate-line aggregation hash equivalence, idempotent replay with header, conflict detection on changed payload, concurrent P2002 race hash mismatch (409), bounded polling for committed winner response, controlled 503 on stalled winner, database timeout handling without leaking Prisma internals, read-only reprint, idempotent cancellation, cashier patch forbidden, short key rejection, long key rejection, invalid key character rejection, cart line limit rejection (> 100), quantity overflow rejection (> 10,000), and bounded DB persistence for customer/notes/reference.
- [`tests/integration/customer-orders.test.ts`](file:///home/amann/Freelance/anishDa/quickcart/tests/integration/customer-orders.test.ts):
  - 6 tests: Missing items validation, missing customer/address details validation, sanitized 503 Service Unavailable for database infrastructure timeouts, sanitized 500 for unhandled internal failures, cart line limit rejection (> 100 lines), and quantity limit rejection (> 10,000).
- [`tests/integration/postgres-concurrency.test.ts`](file:///home/amann/Freelance/anishDa/quickcart/tests/integration/postgres-concurrency.test.ts):
  - Opt-in concurrency stress test suite against real PostgreSQL verifying both stock non-negativity and last-active-admin demotion prevention under real PostgreSQL Serializable isolation.

---

## 4. Rate Limiting Architecture & Production Boundary Note

> [!IMPORTANT]
> **In-Memory Rate Limiting Scope Disclaimer:**  
> The rate limiting implementation in [`lib/rateLimit.ts`](file:///home/amann/Freelance/anishDa/quickcart/lib/rateLimit.ts) operates on a local, in-memory sliding window cache maintained within the current Node.js process / serverless instance.
>
> **What it provides:**
> - High-speed, zero-latency protection against rapid bursts, client UI double-clicks, and runaway loops on a single application instance.
>
> **What it does NOT guarantee:**
> - It is **not** a globally distributed abuse-control guarantee across multiple horizontally scaled Node.js containers or serverless edge instances. In multi-instance or serverless autoscale environments, requests routed to different container processes maintain independent memory buckets.
>
> **Recommended Production Deployment Architecture:**
> - For distributed environments requiring strict global quotas across all instances, a shared state store (such as Redis / Upstash with atomic token buckets or Cloudflare Durable Objects / KV) should back the rate limiter.

---

## 5. Database Migration & Deployment Instructions

### Applying the Migration
The migration is structured as non-destructive and additive (no table drops or column removals). Note: "Zero downtime" cannot be definitively claimed without production-like canary or staging validation under live traffic.

#### Option A: Prisma Migrate (Recommended)
```bash
npx prisma migrate deploy
```

#### Option B: Direct SQL Execution
If running migrations outside Prisma CLI, execute [`prisma/migrations/20261001000000_add_pos_payments_and_idempotency/migration.sql`](file:///home/amann/Freelance/anishDa/quickcart/prisma/migrations/20261001000000_add_pos_payments_and_idempotency/migration.sql):
```sql
-- 1. Add new Role enum values if they do not exist
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'CASHIER';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'MANAGER';

-- 2. Add new PaymentMethod enum values if they do not exist
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'CASH';
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'CARD';
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'OTHER';

-- 3. Create OrderChannel enum if not exists
DO $$ BEGIN
    CREATE TYPE "OrderChannel" AS ENUM ('ONLINE_WEB', 'ONLINE_MOBILE', 'POS');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- 4. Add channel column to "Order" table if not exists
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "channel" "OrderChannel" NOT NULL DEFAULT 'ONLINE_WEB';

-- 5. Add passwordHash and isActive columns to "User" table if not exists
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "passwordHash" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;

-- 6. Create "Payment" table if not exists
CREATE TABLE IF NOT EXISTS "Payment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "tenderedAmount" INTEGER,
    "changeAmount" INTEGER,
    "method" "PaymentMethod" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'COLLECTED',
    "reference" TEXT,
    "notes" TEXT,
    "recordedById" TEXT,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Payment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Payment_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- 7. Create "IdempotencyKey" table if not exists
CREATE TABLE IF NOT EXISTS "IdempotencyKey" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'POS',
    "orderId" TEXT,
    "requestHash" TEXT,
    "response" JSONB,
    "statusCode" INTEGER NOT NULL DEFAULT 200,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "IdempotencyKey_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- 8. Create "OrderSequence" table if not exists
CREATE TABLE IF NOT EXISTS "OrderSequence" (
    "prefix" TEXT NOT NULL,
    "currentVal" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderSequence_pkey" PRIMARY KEY ("prefix")
);

CREATE INDEX IF NOT EXISTS "Order_channel_idx" ON "Order"("channel");
CREATE INDEX IF NOT EXISTS "Payment_orderId_idx" ON "Payment"("orderId");
CREATE UNIQUE INDEX IF NOT EXISTS "IdempotencyKey_key_key" ON "IdempotencyKey"("key");
```

### Initial Staff User Provisioning
1. Log in to `/admin` as an `ADMIN` user.
2. Navigate to **Staff** (`/admin/staff`).
3. Click **Add Staff Member**, select the role (`CASHIER` or `MANAGER`), assign a name, staff email address, and a secure password. (Accounts are provisioned with email and password; phone-based staff login is not supported).
4. The staff member can immediately log in at `/admin/login` using their staff email and password.

---

## 6. Opt-In Real PostgreSQL Concurrency Test Harness

> **Note on Test Execution & Invariant Verification:**  
> The real PostgreSQL concurrency test suite remains intentionally skipped during standard CI/local runs (`npm test`) to avoid failing on environments without a running database service. It is executed only when explicitly pointed to a live disposable PostgreSQL database via `TEST_DATABASE_URL`.
>
> **Verified Invariants in Real PostgreSQL:**
> 1. **Inventory Stock Non-Negativity**: Two concurrent transactions competing for a single remaining stock item (`stockQty = 1`) simultaneously execute `deductInventoryAtomic`. Exactly one succeeds; the second receives `InsufficientStockError`, leaving exactly 0 stock in PostgreSQL.
> 2. **Last-Active-Admin Safety**: Two concurrent transactions attempting to demote both existing active administrators under `isolationLevel: Serializable` cannot both commit. PostgreSQL detects the rw-antidependency cycle and aborts one transaction with serialization failure (`40001`), guaranteeing that at least one active administrator remains.

To verify real row-level lock concurrency on a live PostgreSQL database:

1. Provision a local or disposable test PostgreSQL database (e.g., Docker container):
   ```bash
   docker run --name quickcart-test-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=quickcart_concurrency_test -p 5433:5432 -d postgres:16
   ```
2. Run Prisma migration on the test database:
   ```bash
   DATABASE_URL="postgresql://postgres:postgres@localhost:5433/quickcart_concurrency_test?schema=public" npx prisma migrate deploy
   ```
3. Run the opt-in concurrency test:
   ```bash
   TEST_DATABASE_URL="postgresql://postgres:postgres@localhost:5433/quickcart_concurrency_test?schema=public" npx vitest run tests/integration/postgres-concurrency.test.ts
   ```

**Safety Protections:**
- The test harness explicitly validates that `NODE_ENV !== 'production'`.
- The database name is checked to ensure it contains keywords like `test` or `local` to prevent accidental execution against production databases.

---

## 7. Hardware & Platform Limitations

Verification in this environment was performed exclusively on Linux using software emulation, headless Electron packaging smoke checks, and HTML inspection. **Physical thermal printers, cash drawers, and Windows OS driver spoolers were not verified on actual hardware:**

1. **Physical Thermal Printers & Paper Cutters**:
   - Verification of 80mm and 58mm text rendering across physical ESC/POS hardware printers (e.g., EPSON TM-T88, TVS RP-3200, Posiflex) has not been performed.
   - Verification of hardware cutter commands and paper feed margins has not been tested on physical hardware.
2. **Cash Drawer RJ11 Kick Signaling**:
   - Verification of the 24V pulse triggered through the printer's RJ11 kick port (`ESC p m t1 t2`) upon cash transaction completion requires on-site hardware verification.
3. **Windows WinSpool Integration**:
   - Verification was performed against Electron's `webContents.print` API parameters (`silent: true`, `deviceName`) in Linux. Actual Windows WinSpool driver execution and spooler behavior requires validation on a physical Windows 10/11 workstation.

---

## 8. Remaining Manual Steps for Store Launch

1. **Station Deployment**:
   - Build the Windows portable installer using `npm --prefix desktop run dist`.
   - Install the executable on the cashier desktop at the Siliguri store counter.
   - Set the application URL in settings to the production QuickCart URL (`https://quickcart.yourdomain.com`).
2. **Printer Configuration**:
   - Open printer settings in the desktop POS app (`F10` or Settings button).
   - Select the local Windows USB/network thermal printer from the dropdown.
   - Choose paper size (80mm recommended) and verify silent printing with a test print.
3. **Barcode Scanner Setup**:
   - Plug in USB HID handheld scanner. Verify that scanning an EAN-13 barcode into the POS input triggers auto-addition of the scanned item to the cart.
