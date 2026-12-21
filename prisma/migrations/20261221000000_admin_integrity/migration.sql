ALTER TABLE "OrderStatusHistory" ADD COLUMN "actorId" TEXT;

CREATE INDEX "OrderStatusHistory_actorId_idx" ON "OrderStatusHistory"("actorId");

ALTER TABLE "OrderStatusHistory" ADD CONSTRAINT "OrderStatusHistory_actorId_fkey"
  FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "InventoryImport" ADD COLUMN "rollbackRows" JSONB;

UPDATE "IdempotencyKey"
SET "expiresAt" = "createdAt" + INTERVAL '7 days'
WHERE "channel" = 'POS' AND "expiresAt" IS NULL;
