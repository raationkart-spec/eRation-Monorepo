ALTER TYPE "StockMovementType" ADD VALUE 'SALE_RETURN';

ALTER TABLE "User"
    ADD COLUMN "posPinFailures" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "posPinLockedUntil" TIMESTAMP(3);

ALTER TABLE "StoreConfig"
    ADD COLUMN "posMaxDiscountPercent" INTEGER NOT NULL DEFAULT 20 CHECK ("posMaxDiscountPercent" BETWEEN 0 AND 100),
    ADD COLUMN "shortChangeMaxWriteOff" INTEGER NOT NULL DEFAULT 500 CHECK ("shortChangeMaxWriteOff" >= 0),
    ADD COLUMN "posReturnWindowDays" INTEGER NOT NULL DEFAULT 7 CHECK ("posReturnWindowDays" >= 0);

ALTER TABLE "OrderItem"
    ADD COLUMN "billDiscount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "qtyStepMilli" INTEGER,
    ADD COLUMN "netAtSale" INTEGER,
    ADD COLUMN "uom" "UnitOfMeasure",
    ADD COLUMN "barcodeId" TEXT,
    ADD COLUMN "originalLineId" TEXT;

ALTER TABLE "Shift"
    ADD COLUMN "countedDenominations" JSONB,
    ADD COLUMN "zReport" JSONB;

CREATE UNIQUE INDEX "Shift_one_open_per_terminal" ON "Shift" ("terminalId") WHERE "status" = 'OPEN';

ALTER TABLE "CashbookEntry" ADD COLUMN "reversalOfId" TEXT;
CREATE UNIQUE INDEX "CashbookEntry_reversalOfId_key" ON "CashbookEntry" ("reversalOfId");

ALTER TABLE "Terminal"
    ADD COLUMN "tokenHash" TEXT,
    ADD COLUMN "pairingCodeHash" TEXT,
    ADD COLUMN "pairingExpiresAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Terminal_tokenHash_key" ON "Terminal" ("tokenHash");
CREATE UNIQUE INDEX "Terminal_pairingCodeHash_key" ON "Terminal" ("pairingCodeHash");

ALTER TABLE "Payment" ADD COLUMN "reversalOfId" TEXT;
CREATE UNIQUE INDEX "Payment_reversalOfId_key" ON "Payment" ("reversalOfId");
