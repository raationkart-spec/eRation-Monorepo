-- QuickCart Additive Database Migration
-- Target: Cashier POS, Staff Authentication, Atomic Payments, Idempotency, and Order Sequences
-- Description: Adds CASHIER & MANAGER to Role, CASH, CARD, OTHER to PaymentMethod, creates OrderChannel,
--              adds staff password credentials to User, typed tendered/change to Payment, IdempotencyKey, and OrderSequence.
-- Safety: 100% Additive. No destructive operations (no DROP TABLE, no DROP COLUMN, no ALTER TYPE removals).

-- 1. Extend Role Enum
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'CASHIER';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'MANAGER';

-- 2. Extend PaymentMethod Enum
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'CASH';
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'CARD';
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'OTHER';

-- 3. Create OrderChannel Enum
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OrderChannel') THEN
    CREATE TYPE "OrderChannel" AS ENUM ('ONLINE_WEB', 'ONLINE_MOBILE', 'POS');
  END IF;
END $$;

-- 4. Add staff credentials and active status to User table
ALTER TABLE "User"
ADD COLUMN IF NOT EXISTS "passwordHash" TEXT,
ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;

-- 5. Add channel to Order table
ALTER TABLE "Order"
ADD COLUMN IF NOT EXISTS "channel" "OrderChannel" NOT NULL DEFAULT 'ONLINE_WEB';

-- 6. Create Payment Table
CREATE TABLE IF NOT EXISTS "Payment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "tenderedAmount" INTEGER,
    "changeAmount" INTEGER,
    "method" "PaymentMethod" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'COLLECTED',
    "reference" TEXT,
    "notes" TEXT,
    "recordedById" TEXT,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Payment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Payment_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "Payment_orderId_idx" ON "Payment"("orderId");
CREATE INDEX IF NOT EXISTS "Payment_recordedById_idx" ON "Payment"("recordedById");
CREATE INDEX IF NOT EXISTS "Payment_createdAt_idx" ON "Payment"("createdAt");

-- 7. Create IdempotencyKey Table
CREATE TABLE IF NOT EXISTS "IdempotencyKey" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'POS',
    "orderId" TEXT,
    "requestHash" TEXT,
    "response" JSONB,
    "statusCode" INTEGER NOT NULL DEFAULT 200,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "IdempotencyKey_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- Note: Single unique index on key guarantees uniqueness without redundant non-unique index
CREATE UNIQUE INDEX IF NOT EXISTS "IdempotencyKey_key_key" ON "IdempotencyKey"("key");
CREATE UNIQUE INDEX IF NOT EXISTS "IdempotencyKey_orderId_key" ON "IdempotencyKey"("orderId");
CREATE INDEX IF NOT EXISTS "IdempotencyKey_expiresAt_idx" ON "IdempotencyKey"("expiresAt");

-- 8. Create OrderSequence Table
CREATE TABLE IF NOT EXISTS "OrderSequence" (
    "prefix" TEXT NOT NULL,
    "currentVal" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrderSequence_pkey" PRIMARY KEY ("prefix")
);
