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

## POS UI Integration (`app/admin/pos/page.tsx`)

The POS UI should detect `window.quickcartDesktop?.offline` and prefer it over direct network calls when running inside Electron:

```ts
const offline = typeof window !== "undefined" ? window.quickcartDesktop?.offline : undefined;

// 1. Catalog & search
const products = offline ? await offline.getCatalog() : await fetchCatalogFromApi();
const matches = offline ? await offline.searchProducts(query) : await searchProductsApi(query);
const scanned = offline ? await offline.findByBarcode(code) : await lookupBarcodeApi(code);

// 2. Checkout: queue locally when offline (or always via offline-first outbox on desktop)
if (offline && (!navigator.onLine || forceOfflineQueue)) {
  const { localId, invoiceNumber } = await offline.queueSale(salePayload);
  // Print receipt immediately using invoiceNumber
}

// 3. Held bills
const held = offline ? await offline.listHeldBills() : localHeldBills;
await offline?.saveHeldBill({ id, label, payload });
await offline?.deleteHeldBill(id);

// 4. Sync status badge & live updates
const status = await offline?.getSyncStatus(); // { online, pending, deadLetters, lastPullAt }
const unsubscribe = offline?.onSyncEvent((evt) => {
  // evt.type: "sync-status" | "catalog-updated" | "sale-synced" | "dead-letter" | "block-reserved" | "sync-error"
});
```
