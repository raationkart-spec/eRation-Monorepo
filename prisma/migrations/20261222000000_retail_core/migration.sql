BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Rename existing balances and movement columns before scaling them in place.
ALTER TABLE "Product" RENAME COLUMN "stockQty" TO "stockMilli";
ALTER TABLE "Product" RENAME COLUMN "lowStockThreshold" TO "lowStockMilli";
ALTER TABLE "StockMovement" RENAME COLUMN "delta" TO "deltaMilli";
ALTER TABLE "StockMovement" RENAME COLUMN "beforeQty" TO "beforeMilli";
ALTER TABLE "StockMovement" RENAME COLUMN "afterQty" TO "afterMilli";

-- CreateEnum
CREATE TYPE "UnitOfMeasure" AS ENUM ('PCS', 'KG', 'G', 'L', 'ML', 'PACK', 'BOX', 'DOZEN');

-- CreateEnum
CREATE TYPE "PartyType" AS ENUM ('CUSTOMER', 'SUPPLIER', 'BOTH');

-- CreateEnum
CREATE TYPE "PartyLedgerEntryType" AS ENUM ('SALE', 'PAYMENT_IN', 'PAYMENT_OUT', 'PURCHASE', 'SALE_RETURN', 'PURCHASE_RETURN', 'OPENING', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "PurchaseStatus" AS ENUM ('DRAFT', 'POSTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OrderType" AS ENUM ('SALE', 'SALE_RETURN');

-- CreateEnum
CREATE TYPE "ShiftStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "CashbookAccount" AS ENUM ('CASH_DRAWER', 'UPI', 'BANK', 'OWNER');

-- CreateEnum
CREATE TYPE "CashbookDirection" AS ENUM ('IN', 'OUT');

-- CreateEnum
CREATE TYPE "CashbookEntryType" AS ENUM ('SALE', 'SALE_REFUND', 'PETTY_PAYOUT', 'EXPENSE', 'PURCHASE_PAYMENT', 'SUPPLIER_PAYMENT', 'KHATA_COLLECTION', 'RIDER_COD_DEPOSIT', 'CASH_IN', 'OWNER_WITHDRAWAL', 'BANK_DEPOSIT', 'OPENING', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "RoundOffMode" AS ENUM ('NEAREST_RUPEE', 'NONE', 'DOWN_RUPEE');

ALTER TYPE "PaymentMethod" ADD VALUE 'CREDIT';
ALTER TYPE "PaymentMethod" ADD VALUE 'WALLET';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "posPinHash" TEXT;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "alternateUnits" JSONB,
ADD COLUMN     "avgCost" INTEGER,
ADD COLUMN     "costPrice" INTEGER,
ADD COLUMN     "isLoose" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "openingStockMilli" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "qtyStepMilli" INTEGER NOT NULL DEFAULT 1000,
ADD COLUMN     "reorderLevelMilli" INTEGER,
ADD COLUMN     "reorderQtyMilli" INTEGER,
ADD COLUMN     "storeId" TEXT NOT NULL DEFAULT 'main',
ADD COLUMN     "trackBatch" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "uom" "UnitOfMeasure" NOT NULL DEFAULT 'PCS',
ADD COLUMN     "wholesaleMinQtyMilli" INTEGER,
ADD COLUMN     "wholesalePrice" INTEGER;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "billDiscount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "cashTendered" INTEGER,
ADD COLUMN     "cashierId" TEXT,
ADD COLUMN     "changeGiven" INTEGER,
ADD COLUMN     "dueAmount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "invoiceNumber" TEXT,
ADD COLUMN     "originalOrderId" TEXT,
ADD COLUMN     "partyId" TEXT,
ADD COLUMN     "roundOff" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "shiftId" TEXT,
ADD COLUMN     "storeId" TEXT NOT NULL DEFAULT 'main',
ADD COLUMN     "terminalId" TEXT,
ADD COLUMN     "type" "OrderType" NOT NULL DEFAULT 'SALE';

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "batchId" TEXT,
ADD COLUMN     "costAtSale" INTEGER,
ADD COLUMN     "discount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "qtyMilli" INTEGER,
ADD COLUMN     "returnedQtyMilli" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "StoreConfig" ADD COLUMN     "address" TEXT,
ADD COLUMN     "allowNegativeStock" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "cashDenominations" INTEGER[] NOT NULL DEFAULT ARRAY[2000, 500, 200, 100, 50, 20, 10, 5, 2, 1]::INTEGER[],
ADD COLUMN     "fssaiNumber" TEXT,
ADD COLUMN     "legalName" TEXT,
ADD COLUMN     "onlineInvoicePrefix" TEXT NOT NULL DEFAULT 'SO',
ADD COLUMN     "pettyCategories" TEXT[] NOT NULL DEFAULT ARRAY['tea', 'transport', 'labour', 'cleaning', 'loading/unloading', 'donation', 'misc']::TEXT[],
ADD COLUMN     "pettyPayoutMaxWithoutApproval" INTEGER NOT NULL DEFAULT 5000,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "posInvoicePrefix" TEXT NOT NULL DEFAULT 'SM',
ADD COLUMN     "printerSettings" JSONB,
ADD COLUMN     "purchaseInvoicePrefix" TEXT NOT NULL DEFAULT 'PU',
ADD COLUMN     "receiptFooter" TEXT,
ADD COLUMN     "receiptTerms" TEXT,
ADD COLUMN     "returnInvoicePrefix" TEXT NOT NULL DEFAULT 'SR',
ADD COLUMN     "roundOffMode" "RoundOffMode" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "upiVpa" TEXT;

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN "batchId" TEXT,
ADD COLUMN "storeId" TEXT NOT NULL DEFAULT 'main';

-- Integer overflow aborts the migration instead of truncating stock.
UPDATE "Product"
SET "stockMilli" = "stockMilli" * 1000,
    "lowStockMilli" = "lowStockMilli" * 1000;
ALTER TABLE "Product" ALTER COLUMN "lowStockMilli" SET DEFAULT 5000;
ALTER TABLE "Product" ADD CONSTRAINT "Product_qtyStepMilli_positive" CHECK ("qtyStepMilli" > 0);

UPDATE "StockMovement"
SET "deltaMilli" = "deltaMilli" * 1000,
    "beforeMilli" = "beforeMilli" * 1000,
    "afterMilli" = "afterMilli" * 1000;

-- A product without movements starts at its recorded stock. With history,
-- the earliest movement supplies its opening balance for reconciliation.
UPDATE "Product" SET "openingStockMilli" = "stockMilli";
UPDATE "Product" AS product SET "openingStockMilli" = opening."beforeMilli"
FROM (
    SELECT DISTINCT ON ("productId") "productId", "beforeMilli"
    FROM "StockMovement"
    ORDER BY "productId", "createdAt", "id"
) AS opening
WHERE opening."productId" = product."id";

UPDATE "OrderItem" SET "qtyMilli" = "quantity" * 1000;
ALTER TABLE "OrderItem" ALTER COLUMN "qtyMilli" SET NOT NULL;

-- Legacy cash sales retain tender/change where a single cash payment was recorded.
UPDATE "Order" AS sale
SET "cashTendered" = payment.tendered, "changeGiven" = payment.change
FROM (
    SELECT "orderId", MAX("tenderedAmount") AS tendered, MAX("changeAmount") AS change
    FROM "Payment"
    WHERE "method" = 'CASH' AND "status" = 'COLLECTED'
    GROUP BY "orderId" HAVING COUNT(*) = 1
) AS payment
WHERE sale."id" = payment."orderId" AND sale."paymentMethod" = 'CASH';

-- CreateTable
CREATE TABLE "ProductBarcode" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "unitMultiplierMilli" INTEGER NOT NULL DEFAULT 1000,
    "priceOverride" INTEGER,

    CONSTRAINT "ProductBarcode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Batch" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "batchNo" TEXT NOT NULL,
    "mfgDate" DATE,
    "expiryDate" DATE,
    "mrp" INTEGER NOT NULL,
    "costPrice" INTEGER NOT NULL,
    "qtyMilli" INTEGER NOT NULL,

    CONSTRAINT "Batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Party" (
    "id" TEXT NOT NULL,
    "type" "PartyType" NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "address" TEXT,
    "creditLimit" INTEGER,
    "openingBalance" INTEGER NOT NULL DEFAULT 0,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "userId" TEXT,

    CONSTRAINT "Party_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartyLedgerEntry" (
    "id" TEXT NOT NULL,
    "partyId" TEXT NOT NULL,
    "type" "PartyLedgerEntryType" NOT NULL,
    "debit" INTEGER NOT NULL DEFAULT 0,
    "credit" INTEGER NOT NULL DEFAULT 0,
    "balanceAfter" INTEGER NOT NULL,
    "refType" TEXT,
    "refId" TEXT,
    "note" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartyLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Purchase" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "billNo" TEXT NOT NULL,
    "billDate" DATE NOT NULL,
    "docNumber" TEXT,
    "subtotal" INTEGER NOT NULL,
    "discount" INTEGER NOT NULL DEFAULT 0,
    "otherCharges" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL,
    "paid" INTEGER NOT NULL DEFAULT 0,
    "status" "PurchaseStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Purchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseItem" (
    "id" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL,
    "freeQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "rate" INTEGER NOT NULL,
    "mrp" INTEGER,
    "batchId" TEXT,
    "batchNo" TEXT,
    "mfgDate" DATE,
    "expiryDate" DATE,

    CONSTRAINT "PurchaseItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseReturn" (
    "id" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "docNumber" TEXT,
    "total" INTEGER NOT NULL,
    "status" "PurchaseStatus" NOT NULL DEFAULT 'DRAFT',
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PurchaseReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseReturnItem" (
    "id" TEXT NOT NULL,
    "purchaseReturnId" TEXT NOT NULL,
    "purchaseItemId" TEXT NOT NULL,
    "qtyMilli" INTEGER NOT NULL,
    "freeQtyMilli" INTEGER NOT NULL DEFAULT 0,
    "rate" INTEGER NOT NULL,

    CONSTRAINT "PurchaseReturnItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shift" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'main',
    "terminalId" TEXT NOT NULL,
    "cashierId" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "openingFloat" INTEGER NOT NULL DEFAULT 0,
    "expectedCash" INTEGER NOT NULL DEFAULT 0,
    "countedCash" INTEGER,
    "variance" INTEGER,
    "denominations" JSONB,
    "status" "ShiftStatus" NOT NULL DEFAULT 'OPEN',

    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashbookEntry" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'main',
    "account" "CashbookAccount" NOT NULL,
    "direction" "CashbookDirection" NOT NULL,
    "amount" INTEGER NOT NULL,
    "type" "CashbookEntryType" NOT NULL,
    "category" TEXT,
    "paidTo" TEXT,
    "note" TEXT,
    "refType" TEXT,
    "refId" TEXT,
    "shiftId" TEXT,
    "terminalId" TEXT,
    "actorId" TEXT,
    "approvedById" TEXT,
    "attachmentUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashbookEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Terminal" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'main',
    "deviceFingerprint" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3),
    "offlineBlockStart" INTEGER,
    "offlineBlockEnd" INTEGER,

    CONSTRAINT "Terminal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentSeries" (
    "key" TEXT NOT NULL,
    "fy" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "next" INTEGER NOT NULL DEFAULT 1,
    "storeId" TEXT NOT NULL DEFAULT 'main',

    CONSTRAINT "DocumentSeries_pkey" PRIMARY KEY ("key","fy")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "ip" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductBarcode_code_key" ON "ProductBarcode"("code");

-- CreateIndex
CREATE INDEX "ProductBarcode_productId_idx" ON "ProductBarcode"("productId");

-- CreateIndex
CREATE INDEX "Batch_productId_expiryDate_idx" ON "Batch"("productId", "expiryDate");

-- CreateIndex
CREATE UNIQUE INDEX "Party_phone_key" ON "Party"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "Party_userId_key" ON "Party"("userId");

-- CreateIndex
CREATE INDEX "PartyLedgerEntry_partyId_createdAt_idx" ON "PartyLedgerEntry"("partyId", "createdAt");

-- CreateIndex
CREATE INDEX "PartyLedgerEntry_actorId_idx" ON "PartyLedgerEntry"("actorId");

-- CreateIndex
CREATE UNIQUE INDEX "Purchase_docNumber_key" ON "Purchase"("docNumber");

-- CreateIndex
CREATE INDEX "Purchase_supplierId_billDate_idx" ON "Purchase"("supplierId", "billDate");

-- CreateIndex
CREATE INDEX "PurchaseItem_purchaseId_idx" ON "PurchaseItem"("purchaseId");

-- CreateIndex
CREATE INDEX "PurchaseItem_productId_idx" ON "PurchaseItem"("productId");

-- CreateIndex
CREATE INDEX "PurchaseItem_batchId_idx" ON "PurchaseItem"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseReturn_docNumber_key" ON "PurchaseReturn"("docNumber");

-- CreateIndex
CREATE INDEX "PurchaseReturn_purchaseId_idx" ON "PurchaseReturn"("purchaseId");

-- CreateIndex
CREATE INDEX "PurchaseReturnItem_purchaseReturnId_idx" ON "PurchaseReturnItem"("purchaseReturnId");

-- CreateIndex
CREATE INDEX "PurchaseReturnItem_purchaseItemId_idx" ON "PurchaseReturnItem"("purchaseItemId");

-- CreateIndex
CREATE INDEX "Shift_terminalId_status_idx" ON "Shift"("terminalId", "status");

-- CreateIndex
CREATE INDEX "Shift_cashierId_idx" ON "Shift"("cashierId");

-- CreateIndex
CREATE INDEX "CashbookEntry_account_createdAt_idx" ON "CashbookEntry"("account", "createdAt");

-- CreateIndex
CREATE INDEX "CashbookEntry_type_createdAt_idx" ON "CashbookEntry"("type", "createdAt");

-- CreateIndex
CREATE INDEX "CashbookEntry_shiftId_idx" ON "CashbookEntry"("shiftId");

-- CreateIndex
CREATE INDEX "CashbookEntry_storeId_createdAt_idx" ON "CashbookEntry"("storeId", "createdAt");

-- CreateIndex
CREATE INDEX "CashbookEntry_terminalId_idx" ON "CashbookEntry"("terminalId");

-- CreateIndex
CREATE INDEX "CashbookEntry_actorId_idx" ON "CashbookEntry"("actorId");

-- CreateIndex
CREATE INDEX "CashbookEntry_approvedById_idx" ON "CashbookEntry"("approvedById");

-- CreateIndex
CREATE UNIQUE INDEX "Terminal_deviceFingerprint_key" ON "Terminal"("deviceFingerprint");

-- CreateIndex
CREATE INDEX "AuditLog_entity_entityId_at_idx" ON "AuditLog"("entity", "entityId", "at");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_idx" ON "AuditLog"("actorId");

-- CreateIndex
CREATE INDEX "Product_name_idx" ON "Product" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "Order_invoiceNumber_key" ON "Order"("invoiceNumber");

-- CreateIndex
CREATE INDEX "Order_partyId_createdAt_idx" ON "Order"("partyId", "createdAt");

-- CreateIndex
CREATE INDEX "Order_shiftId_idx" ON "Order"("shiftId");

-- CreateIndex
CREATE INDEX "Order_terminalId_idx" ON "Order"("terminalId");

-- CreateIndex
CREATE INDEX "Order_cashierId_idx" ON "Order"("cashierId");

-- CreateIndex
CREATE INDEX "Order_originalOrderId_idx" ON "Order"("originalOrderId");

-- CreateIndex
CREATE INDEX "OrderItem_batchId_idx" ON "OrderItem"("batchId");

-- CreateIndex
CREATE INDEX "StockMovement_batchId_idx" ON "StockMovement"("batchId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "Party"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "Terminal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_originalOrderId_fkey" FOREIGN KEY ("originalOrderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductBarcode" ADD CONSTRAINT "ProductBarcode_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Batch" ADD CONSTRAINT "Batch_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Party" ADD CONSTRAINT "Party_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartyLedgerEntry" ADD CONSTRAINT "PartyLedgerEntry_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartyLedgerEntry" ADD CONSTRAINT "PartyLedgerEntry_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseItem" ADD CONSTRAINT "PurchaseItem_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseItem" ADD CONSTRAINT "PurchaseItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseItem" ADD CONSTRAINT "PurchaseItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseReturn" ADD CONSTRAINT "PurchaseReturn_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseReturnItem" ADD CONSTRAINT "PurchaseReturnItem_purchaseReturnId_fkey" FOREIGN KEY ("purchaseReturnId") REFERENCES "PurchaseReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseReturnItem" ADD CONSTRAINT "PurchaseReturnItem_purchaseItemId_fkey" FOREIGN KEY ("purchaseItemId") REFERENCES "PurchaseItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "Terminal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashbookEntry" ADD CONSTRAINT "CashbookEntry_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashbookEntry" ADD CONSTRAINT "CashbookEntry_terminalId_fkey" FOREIGN KEY ("terminalId") REFERENCES "Terminal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashbookEntry" ADD CONSTRAINT "CashbookEntry_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashbookEntry" ADD CONSTRAINT "CashbookEntry_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Prefer a matching item code, then an active product, for ambiguous legacy codes.
-- The old mirror is preserved so duplicate source data can be reviewed.
INSERT INTO "ProductBarcode" ("id", "productId", "code", "unitMultiplierMilli")
SELECT DISTINCT ON (btrim("barcode"))
    'legacy:' || "id", "id", btrim("barcode"), 1000
FROM "Product"
WHERE btrim("barcode") <> ''
ORDER BY btrim("barcode"), ("itemCode" = btrim("barcode")) DESC NULLS LAST,
         "isActive" DESC, "createdAt", "id"
ON CONFLICT ("code") DO NOTHING;

-- Existing catalog writers still edit the primary barcode mirror. Keep that
-- code synchronized transactionally, including bulk updates and import rollback.
CREATE FUNCTION sync_product_barcode_mirror() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    old_code text;
    new_code text := NULLIF(btrim(NEW."barcode"), '');
BEGIN
    IF TG_OP = 'UPDATE' THEN
        old_code := NULLIF(btrim(OLD."barcode"), '');
        IF old_code IS NOT DISTINCT FROM new_code THEN
            RETURN NEW;
        END IF;
        DELETE FROM "ProductBarcode" WHERE "productId" = NEW."id" AND "code" = old_code;
    END IF;

    IF new_code IS NOT NULL THEN
        INSERT INTO "ProductBarcode" ("id", "productId", "code", "unitMultiplierMilli")
        VALUES ('legacy:' || NEW."id" || ':' || new_code, NEW."id", new_code, 1000)
        ON CONFLICT ("code") DO UPDATE SET "productId" = EXCLUDED."productId"
        WHERE "ProductBarcode"."productId" = EXCLUDED."productId";
        IF NOT FOUND THEN
            RAISE unique_violation USING CONSTRAINT = 'ProductBarcode_code_key',
                MESSAGE = 'Barcode already belongs to another product';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER product_barcode_mirror
AFTER INSERT OR UPDATE OF "barcode" ON "Product"
FOR EACH ROW EXECUTE FUNCTION sync_product_barcode_mirror();

ALTER TABLE "CashbookEntry" ADD CONSTRAINT "CashbookEntry_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "ProductBarcode" ADD CONSTRAINT "ProductBarcode_multiplier_positive" CHECK ("unitMultiplierMilli" > 0);

-- Overrides are prices for the barcode's full pack quantity. Serialize an
-- override write with edits to the parent product's base MRP.
CREATE FUNCTION check_barcode_price_override() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    base_mrp integer;
BEGIN
    IF NEW."priceOverride" IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT "mrp" INTO base_mrp FROM "Product" WHERE id = NEW."productId" FOR UPDATE;
    IF NEW."priceOverride" < 0
       OR NEW."priceOverride"::bigint * 1000 > base_mrp::bigint * NEW."unitMultiplierMilli" THEN
        RAISE check_violation USING MESSAGE = 'Barcode price override must be within the pack MRP';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER barcode_price_override
BEFORE INSERT OR UPDATE OF "productId", "priceOverride", "unitMultiplierMilli" ON "ProductBarcode"
FOR EACH ROW EXECUTE FUNCTION check_barcode_price_override();

CREATE FUNCTION check_product_mrp_overrides() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."mrp" < OLD."mrp" AND EXISTS (
        SELECT FROM "ProductBarcode"
        WHERE "productId" = NEW.id
          AND "priceOverride"::bigint * 1000 > NEW."mrp"::bigint * "unitMultiplierMilli"
    ) THEN
        RAISE check_violation USING MESSAGE = 'New product MRP is below an existing barcode price override';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER product_mrp_overrides
BEFORE UPDATE OF "mrp" ON "Product"
FOR EACH ROW EXECUTE FUNCTION check_product_mrp_overrides();

COMMIT;
