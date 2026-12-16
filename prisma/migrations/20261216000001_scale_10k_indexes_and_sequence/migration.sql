-- Additive scale migration for 10,000+ daily transactions:
-- 1. Lock-free PostgreSQL sequence for race-free order numbering (eliminates OrderSequence hot-row lock)
-- 2. Composite indexes for paginated orders, daily reports, online queue, and exact barcode lookups

CREATE SEQUENCE IF NOT EXISTS "order_number_seq" START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

CREATE INDEX IF NOT EXISTS "Product_barcode_idx" ON "Product"("barcode");
CREATE INDEX IF NOT EXISTS "Product_isActive_sortOrder_name_idx" ON "Product"("isActive", "sortOrder", "name");
CREATE INDEX IF NOT EXISTS "Product_categorySlug_isActive_idx" ON "Product"("categorySlug", "isActive");

CREATE INDEX IF NOT EXISTS "Order_createdAt_idx" ON "Order"("createdAt");
CREATE INDEX IF NOT EXISTS "Order_status_createdAt_idx" ON "Order"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "Order_channel_status_createdAt_idx" ON "Order"("channel", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "Order_userId_createdAt_idx" ON "Order"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "Order_customerPhone_idx" ON "Order"("customerPhone");

CREATE INDEX IF NOT EXISTS "OrderItem_orderId_idx" ON "OrderItem"("orderId");
CREATE INDEX IF NOT EXISTS "OrderItem_productId_idx" ON "OrderItem"("productId");
