-- Stock movement types for opening stock and purchase returns/cancellations.
ALTER TYPE "StockMovementType" ADD VALUE IF NOT EXISTS 'OPENING';
ALTER TYPE "StockMovementType" ADD VALUE IF NOT EXISTS 'PURCHASE_RETURN';

-- Item master: rack location and preferred supplier.
ALTER TABLE "Product" ADD COLUMN "rackLocation" TEXT, ADD COLUMN "preferredSupplierId" TEXT;
ALTER TABLE "Product" ADD CONSTRAINT "Product_preferredSupplierId_fkey"
  FOREIGN KEY ("preferredSupplierId") REFERENCES "Party"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Product_preferredSupplierId_idx" ON "Product"("preferredSupplierId");

-- Purchases.
ALTER TABLE "Purchase"
  ADD COLUMN "roundOff" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "payNow" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "payAccount" "CashbookAccount",
  ADD COLUMN "billPhotoUrl" TEXT,
  ADD COLUMN "note" TEXT,
  ADD COLUMN "postedAt" TIMESTAMP(3),
  ADD COLUMN "cancelledAt" TIMESTAMP(3);
ALTER TABLE "PurchaseItem"
  ADD COLUMN "discountBp" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lineTotal" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PurchaseReturn"
  ADD COLUMN "refund" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "refundAccount" "CashbookAccount",
  ADD COLUMN "postedAt" TIMESTAMP(3);
