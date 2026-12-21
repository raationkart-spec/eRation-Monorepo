# Deploy notes (pending production rollout)

## Baseline migration
`prisma/migrations/20260920000000_initial_schema` was added so a fresh database can be built from migrations alone.
The production database already has these tables, so **before** running `prisma migrate deploy` in production, mark the baseline as applied:

```bash
npx prisma migrate resolve --applied 20260920000000_initial_schema
npx prisma migrate deploy
```

Rehearse on a Neon branch of production first. Use `prisma migrate diff --from-url "$DIRECT_URL" --to-schema-datamodel prisma/schema.prisma` to compare Prisma-managed objects. The retail migration also creates SQL triggers and checks.

## Retail core migration

`20261222000000_retail_core` renames the product stock and stock movement quantity columns in place and multiplies historical quantities by 1,000. It also backfills `OrderItem.qtyMilli`, the inventory opening baseline, the primary barcode rows and available historical cash tender and change. Historical invoices and cashbook entries begin at cutover. Earlier collected orders without payment rows are backfilled by `20261228020000_backfill_cod_payments` (idempotent). Set `RECONCILE_SINCE` (ISO timestamp) to additionally limit the payment and cash reconcile checks to newer records.

This migration takes write locks and rewrites inventory history, order lines, and product rows. It also builds the product-name trigram index. Deploy during a short maintenance window and drain old web workers, POS traffic, and inventory jobs. The prior app version expects the old database columns. Apply the migration, deploy the matching app and Prisma Client, and then re-enable writers. Installed clients continue to receive whole-unit `stockQty` from the new API.

Before production cutover:

1. Take a backup or snapshot. Rehearse `prisma migrate deploy` using the intended direct connection on a populated staging database.
2. Confirm the migration role can create the `pg_trgm` extension and the operator class is available on its search path.
3. Check the legacy quantity columns for values outside −2,147,483 through 2,147,483 whole units. An out-of-range value aborts the transaction on integer overflow.
   Pre-flight query (must return 0 rows; run against the production direct URL):
   ```sql
   SELECT id, quantity FROM "OrderItem" WHERE quantity > 2147483;
   ```
   If the migration fails midway it rolls back, but Prisma then refuses every later `migrate deploy` with **P3009**. After fixing the data, recover with:
   ```bash
   npx prisma migrate resolve --rolled-back 20261222000000_retail_core
   npx prisma migrate deploy
   ```
4. Review duplicate trimmed product barcodes. The backfill retains one lookup row per code, preferring a matching item code, then an active product, then the earliest product. Every source mirror is retained.
5. Run `npx tsx scripts/reconcile.ts` after the migration and investigate any drift before resuming writes. Legacy history gaps can surface here. Restoring the pre-cutover snapshot after accepting new sales would discard those sales, so keep a recovery copy of the new data before attempting a rollback.

Run `bash scripts/verify-retail-core-migration.sh` from the repository root to rehearse on a throwaway local PostgreSQL database. The script applies the previous migrations, inserts signed stock, a movement, an order item, and a barcode, then applies this migration and asserts the conversions. It repeats `migrate deploy` to verify that migration tracking prevents a second scaling pass.

## Legacy Excel imports

Rollback applies the inverse of the import's stored delta. Existing rollback rows and complete older snapshots are converted from whole units when read. Incomplete legacy records return 409.

## Purchases / item master migration

`20261223000000_purchases_item_master` is additive: two `StockMovementType` values (`OPENING`, `PURCHASE_RETURN`), `Product.rackLocation` and `Product.preferredSupplierId` (FK to `Party`, `SET NULL`), plus purchase posting columns on `Purchase`, `PurchaseItem` and `PurchaseReturn`. No data rewrite and no long locks. `ALTER TYPE ... ADD VALUE` cannot be used in the same transaction, which this migration respects.

Opening stock (`/admin/inventory/opening`) is a one-time action per item: it sets stock to the entered quantity and `avgCost`/`costPrice` to the entered cost and writes an `OPENING` movement. Run it on go-live day before the first purchase.

## Purchase orders / fulfilment / rider migration

`20261224000000_po_fulfilment_rider` is additive: `Role` gets `RIDER` (`ALTER TYPE ... ADD VALUE`, not used inside the migration), `OrderItem.pickedQtyMilli` (default 0), `Purchase.purchaseOrderId`, and the `PurchaseOrder`, `PurchaseOrderItem` and `DeliveryAssignment` tables. No data rewrite or long locks. Create rider accounts under Admin → Staff with role RIDER; riders see the Rider screen in the mobile app after signing in again. The SSE route uses `maxDuration = 60` (Vercel Pro or Fluid compute); on a 10 s plan EventSource reconnects automatically.

## Coupon visibility and COD backfill migrations
`20261228010000_coupon_keep_active_public` sets `isPublic = true` on every active coupon, because the previous app listed all active coupons. Mark coupons private afterwards from admin. `20261228020000_backfill_cod_payments` creates a Payment row (amount = order total, paidAt = deliveredAt or updatedAt) for each `COLLECTED` order with no payments; it can be re-run safely.
