-- Additive migration: StockMovement audit ledger + Order.printedAt tracking

-- 1. Create StockMovementType enum if it does not exist
DO $$ BEGIN
    CREATE TYPE "StockMovementType" AS ENUM (
      'SALE_ONLINE',
      'SALE_POS',
      'CANCEL_RESTORE',
      'RESTOCK_PURCHASE',
      'EXCEL_IMPORT',
      'IMPORT_ROLLBACK',
      'MANUAL_ADJUSTMENT',
      'DAMAGE_SHRINKAGE'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- 2. Add printedAt column to Order table if it does not exist
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "printedAt" TIMESTAMP(3);

-- 3. Create StockMovement table if it does not exist
CREATE TABLE IF NOT EXISTS "StockMovement" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "beforeQty" INTEGER NOT NULL,
    "afterQty" INTEGER NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "referenceId" TEXT,
    "reason" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StockMovement_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StockMovement_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- 4. Create indexes for fast product history & reference lookups
CREATE INDEX IF NOT EXISTS "StockMovement_productId_createdAt_idx" ON "StockMovement"("productId", "createdAt");
CREATE INDEX IF NOT EXISTS "StockMovement_referenceId_idx" ON "StockMovement"("referenceId");
CREATE INDEX IF NOT EXISTS "StockMovement_type_createdAt_idx" ON "StockMovement"("type", "createdAt");
