-- P6-1: foreign-key / lookup indexes found missing during load testing.
-- Return processing and reconcile aggregate OrderItem by originalLineId; order detail pages
-- read OrderStatusHistory by orderId; address lists read by userId. Additive, no data change.
CREATE INDEX IF NOT EXISTS "OrderItem_originalLineId_idx" ON "OrderItem"("originalLineId");
CREATE INDEX IF NOT EXISTS "OrderStatusHistory_orderId_at_idx" ON "OrderStatusHistory"("orderId", "at");
CREATE INDEX IF NOT EXISTS "Address_userId_idx" ON "Address"("userId");
