-- Historical delivered COD orders were marked COLLECTED without a Payment row, which makes the
-- nightly integrity reconcile report 'payment' drift forever. Backfill them. Idempotent: only
-- orders with no payments at all are touched, and the deterministic id guards re-runs.
INSERT INTO "Payment" ("id", "orderId", "amount", "method", "status", "notes", "paidAt", "createdAt", "updatedAt")
SELECT 'bf_' || o."id", o."id", o."total", o."paymentMethod", 'COLLECTED', 'Backfilled legacy collected order',
       COALESCE(o."deliveredAt", o."updatedAt"), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Order" o
WHERE o."paymentStatus" = 'COLLECTED'
  AND NOT EXISTS (SELECT 1 FROM "Payment" p WHERE p."orderId" = o."id")
ON CONFLICT ("id") DO NOTHING;
