# QuickCart — Data Model & Inventory Semantics

> **Single Source of Truth**: This document details the database entity relationship model, Prisma schemas, financial calculation units, inventory lifecycle, and known domain gaps.

---

## 1. Entity-Relationship Model (Prisma ORM)

```mermaid
erDiagram
    USER ||--o{ ACCOUNT : "links auth providers"
    USER ||--o{ SESSION : "maintains web sessions"
    USER ||--o{ ADDRESS : "saves delivery addresses"
    USER ||--o{ ORDER : "places"
    CATEGORY ||--o{ PRODUCT : "classifies"
    PRODUCT ||--o{ PRODUCT_BARCODE : "scans as"
    PRODUCT ||--o{ BATCH : "tracked by lot"
    PRODUCT ||--o{ STOCK_MOVEMENT : "reconciles"
    PRODUCT ||--o{ ORDER_ITEM : "ordered in"
    PARTY ||--o{ PARTY_LEDGER_ENTRY : "has entries"
    PARTY ||--o{ PURCHASE : "supplies"
    PURCHASE ||--o{ PURCHASE_ITEM : "contains"
    PURCHASE ||--o{ PURCHASE_RETURN : "has returns"
    PURCHASE_RETURN ||--o{ PURCHASE_RETURN_ITEM : "contains"
    PARTY |o--o{ ORDER : "billed to"
    TERMINAL ||--o{ SHIFT : "opens"
    SHIFT |o--o{ ORDER : "records"
    SHIFT |o--o{ CASHBOOK_ENTRY : "records"
    ORDER ||--o{ PAYMENT : "collects"
    PRODUCT ||--o{ FLASH_DEAL : "featured in"
    PRODUCT ||--o{ BUNDLE_ITEM : "bundled into"
    BUNDLE ||--o{ BUNDLE_ITEM : "contains"
    ORDER ||--o{ ORDER_ITEM : "contains"
    ORDER ||--o{ ORDER_STATUS_HISTORY : "tracks timeline"
    ADDRESS ||--o{ ORDER : "destination for"

    USER {
        string id PK
        string name
        string email UK
        datetime emailVerified
        string image
        string phone UK
        Role role "CUSTOMER | ADMIN | CASHIER | MANAGER"
        string[] permissions
        string posPinHash
        int tokenBalance "loyalty coins"
        datetime createdAt
        datetime updatedAt
    }

    CATEGORY {
        string id PK
        string name
        string slug UK
        string emoji
        string imageUrl
        int sortOrder
        boolean isActive
    }

    PRODUCT {
        string id PK
        string name
        string slug UK
        string description
        string categorySlug FK
        string brand
        string unit "e.g. 500g, 1L"
        string itemCode UK "POS SKU with leading zeros preserved (e.g. 00491823, 100PB349)"
        string barcode "barcode string for rendering"
        string barcodeSymbology "CODE128 | EAN13"
        int mrp "paise"
        int price "paise"
        int stockMilli "signed milli-units"
        int openingStockMilli "reconciliation baseline"
        int lowStockMilli "default 5000"
        UnitOfMeasure uom
        boolean isLoose
        int qtyStepMilli
        int costPrice "paise"
        int avgCost "paise"
        string storeId
        string emoji
        string imageUrl
        string[] tags
        boolean isActive
        boolean isFeatured
        int sortOrder
    }

    ORDER {
        string id PK
        string orderNumber UK "internal tracking"
        string invoiceNumber UK "financial-year invoice"
        string partyId FK
        string shiftId FK
        int cashTendered "paise"
        int changeGiven "paise"
        string userId FK "nullable for guest checkout"
        string customerName
        string customerPhone
        string addressId FK
        string addressLine
        OrderStatus status "PLACED, CONFIRMED, etc."
        PaymentMethod paymentMethod "COD, RAZORPAY, UPI"
        PaymentStatus paymentStatus "PENDING, COLLECTED, FAILED, REFUNDED"
        int subtotal "paise"
        int deliveryFee "paise"
        int platformFee "paise"
        int discount "paise"
        string couponCode
        int tokenDiscount "paise"
        int tokensEarned "count"
        int tokensRedeemed "count"
        int total "paise"
        string notes
        datetime createdAt
        datetime deliveredAt
    }

    ORDER_ITEM {
        string id PK
        string orderId FK
        string productId FK "nullable if deleted"
        string name
        string unit
        string emoji
        int price "paise"
        int mrp "paise"
        int quantity "legacy rounded-up units"
        int qtyMilli "sold quantity"
        string batchId FK
        int subtotal "paise"
    }

    ORDER_STATUS_HISTORY {
        string id PK
        string orderId FK
        OrderStatus status
        string note
        datetime at
    }

    STORE_CONFIG {
        string id PK "default"
        int deliveryFee "default: 3900 paise"
        int freeDeliveryThreshold "default: 39900 paise"
        int minOrderValue "default: 9900 paise"
        int platformFee "default: 200 paise"
        string storeName "default: QuickCart"
        boolean isStoreOpen "default: true"
    }

    COUPON {
        string id PK
        string code UK
        string description
        DiscountType discountType "PERCENTAGE | FLAT"
        int discountValue "percentage or paise"
        int minOrderValue "paise"
        int maxDiscount "paise"
        datetime expiresAt
        int usageLimit
        int usedCount
        boolean isActive
    }

    SERVICEABLE_PINCODE {
        string pincode PK "e.g. 734001"
        datetime createdAt
    }

    EMAIL_OTP {
        string id PK
        string email
        string otp "6-digit string"
        datetime expiresAt
        datetime createdAt
    }

    INVENTORY_IMPORT {
        string id PK
        string fileHash "SHA-256 idempotency hash"
        string fileName
        int fileSize
        string sheetName
        string importedBy "admin email"
        int totalRows
        int createdCount
        int updatedCount
        int skippedCount
        int errorCount
        int shortageCount "negative inventory count"
        int missingCodeCount
        ImportStatus status "COMMITTED | ROLLED_BACK | FAILED"
        json summary "rollback snapshot array and configuration"
        datetime createdAt
        datetime updatedAt
    }
```

---

## 2. Enums Definition

| Enum Name | Allowed Values | Semantic Meaning |
| :--- | :--- | :--- |
| `Role` | `CUSTOMER`, `ADMIN` | User privilege boundary. `ADMIN` has full access to `/admin` and `/api/admin/*`. |
| `OrderStatus` | `PLACED`, `CONFIRMED`, `PACKED`, `OUT_FOR_DELIVERY`, `DELIVERED`, `CANCELLED` | Order fulfillment lifecycle state machine. |
| `PaymentStatus` | `PENDING`, `COLLECTED`, `FAILED`, `REFUNDED` | Monetary collection status. Advances to `COLLECTED` upon COD delivery; `REFUNDED` on cancellation. |
| `PaymentMethod` | `COD`, `RAZORPAY`, `UPI` | Payment instrument. Currently `COD` is active in storefront operations. |
| `DiscountType` | `PERCENTAGE`, `FLAT` | Promotion discount computation type. |
| `ImportStatus` | `COMMITTED`, `ROLLED_BACK`, `FAILED` | Inventory bulk import audit log state machine. |
| `SymbologyType` | `CODE128`, `EAN13` | Universal barcode symbology resolver type. |

---

## 3. Financial Units & Money Semantics

### Standard Monetary Representation
> [!IMPORTANT]
> **Paise Unit Rule**: All monetary values in the database, API payloads, Zustand stores, and calculation pipelines are strictly stored and computed as **integers in Indian Paise** (1 Rupee = 100 Paise).
> - Example: ₹39.00 Delivery Fee = `3900`
> - Example: ₹399.00 Free Delivery Threshold = `39900`
> - Example: ₹2.00 Platform Fee = `200`
> - Example: ₹72.36 Item Price = `7236`

### Price Calculation Formula
$$\text{Total} = \max(0, \text{Subtotal} + \text{DeliveryFee} + \text{PlatformFee} - \text{CouponDiscount} - \text{TokenDiscount})$$

Where:
- **Subtotal**: $\sum (\text{item.price} \times \text{item.quantity})$
- **DeliveryFee**: If $\text{Subtotal} \ge \text{StoreConfig.freeDeliveryThreshold}$, then `0`; else `StoreConfig.deliveryFee` (`3900` paise).
- **PlatformFee**: Fixed `200` paise (₹2).
- **Token Discount**: Loyalty tokens redeemed in blocks of 100. Every 100 tokens = ₹25 (`2500` paise).
- **Tokens Earned**: 1 token per ₹10 spent on subtotal: $\lfloor \text{Subtotal} / 1000 \rfloor$.
- **Lower Bound**: The total is wrapped with `Math.max(0, ...)` to ensure an order total can never be negative.

---

## 4. Stock & Inventory Semantics

Postgres stores physical stock in signed integer milli-units. For example, 1 piece is 1,000, and 0.375 kg is 375. Negative balances imported from retail files represent shortages. Storefront product responses expose `stockMilli`, `uom`, `isLoose`, and `qtyStepMilli` alongside `stockQty = floor(stockMilli / 1000)` for installed clients. The POS catalog also returns the barcode codes and pack multipliers. Whole-unit carts use the compatibility view.

Checkout accepts legacy `quantity` or `qtyMilli`. Loose items require `qtyMilli` in multiples of their configured step. `OrderItem.qtyMilli` holds the sold quantity. `OrderItem.quantity` is rounded up for legacy screens. A line's selling price is per base unit and its subtotal is rounded half up to the nearest paise. The existing checkout routes require a batch-aware flow for products with `trackBatch` enabled.

POS and online checkout use conditional stock decrements. Sales, cancellations, admin stock edits and imports write `StockMovement.deltaMilli`, `beforeMilli` and `afterMilli` in the same transaction as the stock change. An import rollback reverses the import's delta, so stock sold after an import stays deducted. `Product.openingStockMilli` supplies the baseline for reconciliation.

`ProductBarcode.code` is unique. Each row can represent a different pack quantity through `unitMultiplierMilli`. A pack price override is bounded by the scaled product MRP. `Product.barcode` is the deprecated primary mirror for existing clients. Product updates and import rollbacks synchronize the mirror's barcode row transactionally.

`StockAudit` (`ALL | CATEGORY | RACK`, status `DRAFT | COUNTING | REVIEW | APPLIED | CANCELLED`) and `StockAuditLine` (`systemQtyMilliAtCount`, `countedQtyMilli`, unique on `[auditId, productId]`) record physical stock takes. `systemQtyMilliAtCount` snapshots `Product.stockMilli` when an item is first counted; applying the audit posts bulk `MANUAL_ADJUSTMENT` ledger rows for `countedQtyMilli - systemQtyMilliAtCount`, preserving sales made between count and apply.

## 5. Retail documents and money ledgers

`DocumentSeries` allocates invoice numbers within the transaction that creates the invoice. The financial year starts on 1 April in Asia/Kolkata. Default prefixes are `SM` (POS), `SO` (online), `SR` (returns) and `PU` (purchases). Prefixes are configured on `StoreConfig` and fixed for a series once its financial year starts. The primary store uses the `default` config row. Additional stores use their store ID as the config ID and need distinct prefixes before issuing invoices because invoice numbers are globally unique. Offline reservations consume a committed number block. `Order.orderNumber` remains the tracking number.

A POS sale locks the cashier's open shift and posts each tender in the invoice transaction. CASH posts the net of tendered cash and change to `CASH_DRAWER`. UPI posts to `UPI` and CARD to `BANK`. CREDIT posts a customer debit to the party ledger, and `Order.dueAmount` records the credit portion. `Payment.tenderedAmount` and `Payment.changeAmount` hold per-tender amounts. `Order.cashTendered` and `Order.changeGiven` hold their invoice totals. Legacy `OTHER` has no cashbook mapping. A zero-total sale has no cashbook movement.

`OrderItem.subtotal` holds the gross line amount on a sale. `OrderItem.discount` holds the line discount. `OrderItem.billDiscount` holds its allocated share of the bill discount. `OrderItem.netAtSale` is the immutable refundable amount after allocating the signed round-off. It also reflects any audited short-change adjustment. Line UOM, quantity step, scanned barcode ID, and lot ID are retained. Product and batch stock are updated together. When an item spans lots, each lot becomes a separate invoice item and the amounts allocate exactly across them.

A return is a positive-value `SALE_RETURN` document numbered in the return series. `Order.originalOrderId` identifies the sale and `OrderItem.originalLineId` identifies the sold line. The transaction conditionally increments the sold line's `returnedQtyMilli`. A return posts a `SALE_RETURN` restock, plus `DAMAGE_SHRINKAGE` for damaged goods, leaving sellable stock unchanged for the damaged quantity. It also posts `SALE_REFUND` money out or a `SALE_RETURN` khata credit. A void keeps the original document and stock, payment, cashbook and party entries. It sets the sale status to `CANCELLED`, marks its original payments `REFUNDED`, and writes compensating entries. `Payment.reversalOfId` and `CashbookEntry.reversalOfId` identify reversed entries and are unique.

`Shift` has a partial unique index allowing one open record per terminal. It stores opening denominations, counted denominations, and the immutable Z snapshot. X reports read the current shift. Pending terminal pairing codes are hashed, expire after ten minutes, and are consumed atomically for a hashed terminal token. `User.posPinFailures` and `User.posPinLockedUntil` track the lockout for the scrypt-hashed PIN.

`StoreConfig.posMaxDiscountPercent` defaults to 20%, `shortChangeMaxWriteOff` defaults to 500 paise, and `posReturnWindowDays` defaults to 7 days. The existing `pettyPayoutMaxWithoutApproval` defaults to 5000 paise. See [POS API](POS_API.md) for the endpoint contracts.

Party debits increase the balance, and credits decrease it. Record a nonzero opening party balance as an `OPENING` entry. Cashbook entries have a positive amount and an explicit direction. A shift's opening float is posted as an `OPENING` inflow to `CASH_DRAWER`, starting with `expectedCash = 0`. The cashbook helper updates expected drawer cash for each shift entry. For cashflow reports, the start is inclusive and the end is exclusive.

## 6. Migration and reconciliation

Apply the retail-core migration using Prisma Migrate. The migration scales legacy quantities in place, backfills barcode rows and establishes the inventory opening balance. See [Deploy notes](DEPLOY_NOTES.md#retail-core-migration) for cutover steps and the populated-database verification script.

Run `npx tsx scripts/reconcile.ts` against the intended database connection. It checks current stock against opening stock plus stock movements, party balances against posted entries, paid order totals against collected payments, returned quantities against return documents, and shift expected cash against cash drawer entries. POS payment reversals, tender cashbook balances and khata postings are also checked against their documents. The script runs in a read-only transaction and exits with status 1 on drift.

---

## 7. Documentation Maintenance Rule

> [!IMPORTANT]
> **Documentation Maintenance Rule**:
> Any database migration, field addition, unit change, or inventory transaction logic adjustment must update this document and be recorded in `docs/CHANGELOG.md` in the same pull request.

### Purchases and item master (P3-1, P3-5, P3-6)

- `Purchase` is a draft until posted. Posting claims the row with `UPDATE ... WHERE status='DRAFT'` (idempotent), allocates the `PU` document number, writes `RESTOCK_PURCHASE` movements (paid + free qty), creates/increments `Batch` rows for `trackBatch` items, updates `avgCost` and `costPrice`, credits the supplier (`PURCHASE`) and, if paid now, debits the supplier (`PAYMENT_OUT`) and posts `PURCHASE_PAYMENT` OUT to the cash book.
- `avgCost = round_half_up((oldQty*oldAvg + paidValue) / (oldQty + qty + freeQty))` in milli-units and paise; free quantity enters at zero cost. If `oldQty <= 0` the old term is dropped, so the new average is the net paid rate (spread over free qty when present). `costPrice` = latest net paid rate.
- Cancelling a posted purchase and purchase returns remove stock with `PURCHASE_RETURN` movements and fail with 409 if the stock is no longer on hand. Cancel books reversing ledger/cash entries; a return books a supplier debit and an optional refund (`PAYMENT_IN` + `SUPPLIER_PAYMENT` IN). `avgCost` is not recomputed on reversals.
- Party balance sign: `balance = Σdebit − Σcredit`; positive = the party owes the store (to receive), negative = the store owes the party (to pay).
- Customer bills settled by payments-in are derived FIFO from the ledger (no per-bill allocation table).
- `Product.rackLocation`, `Product.preferredSupplierId` (Party), `OPENING` stock movements (one per product).

### Purchase orders, fulfilment and riders (P3-2, P5-5, P5-2)

- `PurchaseOrder` (`PO/<fy>/<seq>` from `DocumentSeries` key `PO`) with `PurchaseOrderItem(qtyMilli, rate, receivedQtyMilli)`; status `DRAFT → SENT → PARTIAL → RECEIVED` or `CANCELLED`. "Receive" creates (or re-uses) a DRAFT `Purchase` with `purchaseOrderId` set and lines = outstanding qty. Posting or cancelling that purchase calls `syncPurchaseOrderReceipt`, which recomputes `receivedQtyMilli` from POSTED linked purchases and derives the PO status (idempotent).
- Reorder suggestions (`lib/purchasing/reorder.ts`): a product is listed when `stockMilli <= reorderLevelMilli` or stock covers fewer than N days (default 7) of the 30-day average daily sales (non-cancelled `SALE` orders). Qty = `reorderQtyMilli`, else `ceil(avgDaily × (N + leadDays) − stock)` rounded up to the qty step. Grouped by `preferredSupplierId`.
- `OrderItem.pickedQtyMilli` tracks scanning progress. Picking is allowed in PLACED/CONFIRMED only. Out-of-stock or short-weight reduces the line (0 removes it), restores stock with a `CANCEL_RESTORE` movement, recomputes subtotal, coupon, tokens earned and total (delivery/platform fee and token discount are kept, token discount is capped), and writes a "CALL CUSTOMER" status-history entry and order note.
- `Role.RIDER`. `DeliveryAssignment` (one per order): `riderId`, `pickedUpAt`, `deliveredAt`, `codCollected`, `codMethod` (CASH/UPI), `depositedAt`, `depositShiftId`. Rider delivery creates a `Payment` (COLLECTED), moves the order to DELIVERED, and posts UPI to the cash book `UPI` account (`SALE` IN, ref `ORDER`). Cash is the rider's cash-in-hand: pending = Σ cash `codCollected` − Σ cashbook `RIDER_COD_DEPOSIT` entries with `refType='RIDER_DEPOSIT'`, `refId=riderId`. A deposit posts `RIDER_COD_DEPOSIT` IN to `CASH_DRAWER` (open shift if any) and marks fully covered assignments (oldest first) as deposited.
- Report `rider-cod`: deliveries, cash/UPI collected and cash deposited in the range, plus pending as of now.
- `GET /api/admin/orders/stream` is an SSE feed of new online orders (5 s DB poll, closes at 55 s, `Last-Event-ID` resume).
