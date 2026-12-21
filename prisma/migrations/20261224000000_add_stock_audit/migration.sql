-- CreateEnum
CREATE TYPE "StockAuditScope" AS ENUM ('ALL', 'CATEGORY', 'RACK');

-- CreateEnum
CREATE TYPE "StockAuditStatus" AS ENUM ('DRAFT', 'COUNTING', 'REVIEW', 'APPLIED', 'CANCELLED');

-- CreateTable
CREATE TABLE "StockAudit" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL DEFAULT 'main',
    "title" TEXT,
    "scope" "StockAuditScope" NOT NULL DEFAULT 'ALL',
    "scopeValue" TEXT,
    "status" "StockAuditStatus" NOT NULL DEFAULT 'DRAFT',
    "createdById" TEXT,
    "appliedById" TEXT,
    "appliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockAuditLine" (
    "id" TEXT NOT NULL,
    "auditId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "systemQtyMilliAtCount" INTEGER NOT NULL,
    "countedQtyMilli" INTEGER NOT NULL,
    "countedById" TEXT,
    "countedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockAuditLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockAudit_status_createdAt_idx" ON "StockAudit"("status", "createdAt");

-- CreateIndex
CREATE INDEX "StockAudit_storeId_createdAt_idx" ON "StockAudit"("storeId", "createdAt");

-- CreateIndex
CREATE INDEX "StockAuditLine_auditId_countedAt_idx" ON "StockAuditLine"("auditId", "countedAt");

-- CreateIndex
CREATE INDEX "StockAuditLine_productId_idx" ON "StockAuditLine"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "StockAuditLine_auditId_productId_key" ON "StockAuditLine"("auditId", "productId");

-- AddForeignKey
ALTER TABLE "StockAudit" ADD CONSTRAINT "StockAudit_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAudit" ADD CONSTRAINT "StockAudit_appliedById_fkey" FOREIGN KEY ("appliedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAuditLine" ADD CONSTRAINT "StockAuditLine_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "StockAudit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAuditLine" ADD CONSTRAINT "StockAuditLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockAuditLine" ADD CONSTRAINT "StockAuditLine_countedById_fkey" FOREIGN KEY ("countedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
