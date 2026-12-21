# Offline-First Desktop POS Architecture

## Overview

QuickCart's desktop POS (`desktop/`) uses a local-first SQLite store (`better-sqlite3` in the Electron main process) paired with server delta-sync and an outbox queue. When the internet drops at the counter, cashiers continue scanning, searching (including Hinglish/Bengali synonyms), holding bills, and printing receipts without interruption.

## Server Endpoints

- **`GET /api/admin/pos/catalog?since=<ISO>&cursor=<id>&includeParties=1`**
  - Auth: staff session OR `X-Terminal-Token` (paired terminal token).
  - Returns `{ serverTime, products, tombstones, nextCursor, parties? }` with `Vary: Accept-Encoding` and lean POS-only fields (including `barcodes` and active unexpired `batches`).
  - `tombstones` lists product IDs deactivated (`isActive = false`) since `since`.
- **`GET /api/admin/pos/stock?since=<ISO>`**
  - Auth: staff session OR `X-Terminal-Token`.
  - Returns `{ serverTime, items: [{ productId, stockMilli, updatedAt }] }` so online orders reflect at the counter.
- **`GET /api/admin/pos/stream?since=<ISO>`**
  - Auth: staff session OR `X-Terminal-Token`.
  - Server-Sent Events (SSE) polling every 5s (`event: stock`), matching `app/api/admin/orders/stream`.
- **`POST /api/admin/pos/terminals/[id]/invoice-block`**
  - Auth: `X-Terminal-Token` for terminal `[id]`.
  - Reserves a gapless block of invoice numbers (default `200`) via `reserveBlock()` and persists `offlineBlockStart`, `offlineBlockEnd`, `offlineBlockNext`, `offlineBlockPrefix`, and `offlineBlockFy` on `Terminal`.
- **`POST /api/admin/pos/sales`**
  - Accepts `isOffline: true`, `offlineInvoiceNumber`, `createdAtClient`, and `idempotencyKey`.
  - Validates `offlineInvoiceNumber` is inside the terminal's reserved block and unused (otherwise returns `409`).
  - Allows stock to go negative when `StoreConfig.allowNegativeStock` is true OR `isOffline` is true, sets `Order.hasNegativeStock = true`, writes a `pos.negative_stock` `AuditLog`, and surfaces items in the `negative-stock` report (`lib/reports/definitions/negative-stock.ts`).
  - Over-limit credit on offline sales is a warning (audited as `pos.offline_credit_warning`), not a `409` block.

## Conflict Policy

1. **Catalog & Stock (Server Wins):** Local SQLite tables (`products`, `barcodes`, `batches`, `parties`) are overwritten by server deltas using the `serverTime` watermark.
2. **Sales (Append-Only + Idempotent):** Every offline sale is assigned a unique `offlineInvoiceNumber` from the terminal's reserved block and a client `idempotencyKey` before entering the `outbox` table.
   - `2xx`: Marked `SENT` only after the 2xx response is received (crash-safe; a crash before marking `SENT` replays safely via `Idempotency-Key`).
   - `409`: Treated as a `DEAD_LETTER` (e.g., idempotency payload mismatch or out-of-block invoice number) and emits a `dead-letter` sync event.
   - `5xx` / Network Error: Left `PENDING` with exponential backoff (`1s * 2^attempts`, capped at `60s`) and preserves FIFO order.
3. **Invoice Block Top-Up:** When fewer than `50` numbers remain in the local `invoice_block`, the sync engine reserves the next block of `200`.

## Native Build (`better-sqlite3`)

`desktop/electron-builder.json` enables `"npmRebuild": true` and unpacks `node_modules/better-sqlite3/**/*` via `asarUnpack`.
- On Windows CI / build hosts, `electron-builder --win` automatically rebuilds `better_sqlite3.node` against Electron's Node ABI using `electron-rebuild` (requires Visual Studio Build Tools / Desktop development with C++ on the Windows runner).
- Cross-compiling Windows native `.node` addons from Linux is not supported without a Windows target prebuild; run `npm --prefix desktop run dist` on a Windows runner (or supply `better-sqlite3` win32-x64 prebuilds for the target Electron ABI).

## Electron Shell Cache & Network Drop Survival

1. **Disk-backed Shell & Static Asset Cache (`desktop/src/shellCache.js`):**
   - `desktop/src/main.js` registers `session.defaultSession.protocol.handle(scheme, ...)` for `GET` requests to `/admin/pos`, `/_next/static/**`, `/favicon.ico`, `/manifest.webmanifest`, and `/icons/**` on the target origin.
   - When online, responses (excluding `/login` or `/api/auth` redirects) are written atomically to `userData/pos-shell-cache/`.
   - On cold start offline or 5xx upstream errors, cached HTML and Next.js static chunks are served directly from disk so the register boots into the last cached POS shell.
2. **Never Wipe the Active Cart on Network Drops:**
   - `did-fail-load` checks whether `mainWindow.webContents.getURL()` is already on the target POS origin; if so, it keeps the active DOM and cart intact instead of navigating to a `data:text/html` reconnecting screen.
3. **Offline Cashier & Shift Authorization (`lib/pos/offlineAuth.ts`):**
   - `GET /api/admin/pos/shifts/current?terminalId=...` (with `X-Terminal-Token`) issues an HMAC-SHA256 `offlineGrant` (`<expiresAtMs>.<sig>`) bound to `terminalId`, `shiftId`, `cashierId`, and the terminal token.
   - The Electron UI persists `{ terminal, shift, cashier, offlineGrant, permissions, config, staff }` in SQLite (`settings.offlineSession`) so cold starts offline restore the last verified cashier and open shift.
   - Replaying offline sales (`POST /api/admin/pos/sales`) or offline cash movements (`POST /api/admin/pos/cash-movements`) requires both `X-Terminal-Token` and the valid, unexpired `offlineGrant` for an active staff member.
   - Late sales or cash movements arriving after the shift closed are posted to the original shift with a `pos.offline_closed_shift` (or `pos.offline_closed_shift_cash_movement`) `AuditLog` entry.

## POS UI Integration (`app/admin/pos/page.tsx` & `components/pos/**`)

The POS UI detects `window.quickcartDesktop?.offline` (browser behavior is unchanged when absent):

- **Catalog, Search & Barcode:** `useCatalog`, `Register`, and `useRegisterScan` read from local SQLite (`getCatalog`, `searchProducts`, `findByBarcode`) and refresh on `catalog-updated` / `sale-synced` events.
- **Held Bills:** `usePosCart` persists held bills in SQLite (`listHeldBills`, `saveHeldBill`, `deleteHeldBill`).
- **Checkout & Cash Movements:** When offline, checkout queues through `queueSale` (printing with the offline `invoiceNumber` and showing `"Saved offline · will sync"`); petty/cash movements queue through `queueCashMovement`.
- **Sync Status & Outbox Inspector:** `RegisterHeader` displays pending and dead-letter counts and opens `OutboxPanel` (`listOutbox`, `retryOutboxItem`, `discardOutboxItem`, `syncNow`).
- **Online-Only Guards:** Returns, voids, shift open, and shift close require online connectivity; shift close is blocked while the outbox has pending or dead-letter items.
