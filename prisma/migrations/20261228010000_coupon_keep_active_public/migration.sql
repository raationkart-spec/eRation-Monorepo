-- The previous app listed every active coupon; keep them visible after introducing isPublic.
UPDATE "Coupon" SET "isPublic" = true WHERE "isActive" = true;
