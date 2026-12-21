-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "isOffline" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "createdAtClient" TIMESTAMP(3),
ADD COLUMN     "hasNegativeStock" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Terminal" ADD COLUMN     "offlineBlockNext" INTEGER,
ADD COLUMN     "offlineBlockPrefix" TEXT,
ADD COLUMN     "offlineBlockFy" TEXT;

-- CreateIndex
CREATE INDEX "Order_isOffline_hasNegativeStock_createdAt_idx" ON "Order"("isOffline", "hasNegativeStock", "createdAt");
