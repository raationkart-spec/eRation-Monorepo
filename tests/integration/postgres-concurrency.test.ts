import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { deductInventoryAtomic, InsufficientStockError } from "@/lib/inventory/concurrency";
import { applyProductStockChange } from "@/lib/inventory/ledger";
import { rollbackImportStock } from "@/lib/inventory/importRollback";

/**
 * Opt-In Real PostgreSQL Concurrency Suite
 *
 * SAFETY INVARIANT:
 * This suite connects ONLY to an explicitly configured test database specified
 * via the `TEST_DATABASE_URL` environment variable.
 *
 * To prevent accidental execution against production databases:
 * 1. The test URL MUST contain "test" or "localhost" or "127.0.0.1".
 * 2. It will REFUSE to execute if the URL contains "prod" or "production".
 * 3. If `TEST_DATABASE_URL` is unset, the suite skips cleanly.
 */

const testDbUrl = process.env.TEST_DATABASE_URL;
const isSafeTestUrl =
  Boolean(testDbUrl) &&
  (testDbUrl!.includes("test") || testDbUrl!.includes("localhost") || testDbUrl!.includes("127.0.0.1")) &&
  !testDbUrl!.toLowerCase().includes("prod");

const runRealPgTests = isSafeTestUrl ? describe : describe.skip;

runRealPgTests("Real PostgreSQL Concurrency & Row-Locking Test Suite", () => {
  let prisma: PrismaClient;
  const testProductId = `test_race_${Date.now()}`;

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: {
        db: {
          url: testDbUrl,
        },
      },
    });

    await prisma.$connect();

    // Ensure category exists
    await prisma.category.upsert({
      where: { slug: "test-category" },
      update: {},
      create: {
        name: "Test Category",
        slug: "test-category",
        emoji: "🧪",
      },
    });

    // Seed test product with stock = 1
    await prisma.product.create({
      data: {
        id: testProductId,
        name: "Real PG Test Item",
        slug: `real-pg-test-item-${Date.now()}`,
        categorySlug: "test-category",
        unit: "1 pc",
        mrp: 5000,
        price: 5000,
        stockMilli: 1000,
        openingStockMilli: 1000, // Only 1 in stock!
        isActive: true,
        emoji: "🧪",
      },
    });
  });

  afterAll(async () => {
    if (prisma) {
      try {
        await prisma.product.deleteMany({
          where: { id: testProductId },
        });
      } catch {
        // Cleanup best effort
      }
      await prisma.$disconnect();
    }
  });

  it("simultaneously attempts checkout on stock=1; exactly one succeeds, other fails cleanly without deadlock", async () => {
    // Spawn two concurrent transactions competing for the same item
    const checkout1 = prisma.$transaction(async (tx) => {
      await deductInventoryAtomic(tx, [{ productId: testProductId, quantity: 1 }]);
      return "ORDER_1_SUCCESS";
    });

    const checkout2 = prisma.$transaction(async (tx) => {
      await deductInventoryAtomic(tx, [{ productId: testProductId, quantity: 1 }]);
      return "ORDER_2_SUCCESS";
    });

    const results = await Promise.allSettled([checkout1, checkout2]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    // Exactly one must succeed
    expect(fulfilled).toHaveLength(1);
    // Exactly one must fail due to insufficient stock
    expect(rejected).toHaveLength(1);

    const failureReason = (rejected[0] as PromiseRejectedResult).reason;
    expect(failureReason).toBeInstanceOf(InsufficientStockError);

    // Verify database stock level in real PostgreSQL is exactly 0
    const finalProduct = await prisma.product.findUnique({
      where: { id: testProductId },
      select: { stockMilli: true },
    });
    expect(finalProduct?.stockMilli).toBe(0);
  });

  it("preserves a sale when an inventory import is rolled back", async () => {
    const product = await prisma.product.create({
      data: {
        name: "Before import",
        slug: `${testProductId}-import`,
        categorySlug: "test-category",
        unit: "1 pc",
        mrp: 5000,
        price: 4000,
        stockMilli: 10000,
        openingStockMilli: 10000,
        emoji: "📦",
      },
    });
    const referenceId = `${product.id}-import`;

    try {
      await prisma.$transaction(async (tx) => {
        await tx.product.update({ where: { id: product.id }, data: { name: "Imported" } });
        await applyProductStockChange(tx, product.id, {
          target: 20000,
          type: "EXCEL_IMPORT",
          reason: "Test import",
          referenceId,
        });
      });
      await prisma.$transaction((tx) =>
        deductInventoryAtomic(tx, [{ productId: product.id, quantity: 3 }])
      );
      await prisma.$transaction((tx) =>
        rollbackImportStock(tx, [{
          productId: product.id,
          deltaMilli: 10000,
          previous: {
            name: product.name, mrp: product.mrp, price: product.price, itemCode: null,
            barcode: null, isActive: product.isActive,
          },
        }], referenceId)
      );

      expect(await prisma.product.findUnique({ where: { id: product.id } }))
        .toMatchObject({ name: "Before import", stockMilli: 7000 });
      expect(await prisma.stockMovement.findMany({ where: { referenceId } })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: "EXCEL_IMPORT", deltaMilli: 10000, beforeMilli: 10000, afterMilli: 20000 }),
          expect.objectContaining({ type: "IMPORT_ROLLBACK", deltaMilli: -10000, beforeMilli: 17000, afterMilli: 7000 }),
        ])
      );
    } finally {
      await prisma.product.delete({ where: { id: product.id } });
    }
  });

  /**
   * Last-Active-Admin Invariant Test:
   * Proves that two concurrent administrative demotions cannot both succeed and leave zero active admins.
   * Under Serializable isolation, PostgreSQL detects the predicate dependency cycle (rw-antidependency)
   * and aborts one transaction with serialization failure (40001), ensuring at least 1 admin remains active.
   */
  it("prevents concurrent admin demotions leaving zero active admins under Serializable isolation", async () => {
    const admin1Id = `pg_admin1_${Date.now()}`;
    const admin2Id = `pg_admin2_${Date.now()}`;

    // Seed two active admin users
    await prisma.user.createMany({
      data: [
        { id: admin1Id, email: `${admin1Id}@quickcart.local`, name: "PG Admin 1", role: "ADMIN", isActive: true },
        { id: admin2Id, email: `${admin2Id}@quickcart.local`, name: "PG Admin 2", role: "ADMIN", isActive: true },
      ],
    });

    try {
      // Simulate two concurrent demotions attempting to demote both admins simultaneously
      const demoteAdmin = async (targetId: string) => {
        return await prisma.$transaction(
          async (tx) => {
            const activeCount = await tx.user.count({
              where: { role: "ADMIN", isActive: true },
            });
            if (activeCount <= 1) {
              throw new Error("Cannot disable or demote the last active administrator");
            }
            await tx.user.update({
              where: { id: targetId },
              data: { role: "CASHIER" },
            });
            return "DEMOTED";
          },
          {
            isolationLevel: "Serializable",
            maxWait: 5000,
            timeout: 5000,
          }
        );
      };

      const results = await Promise.allSettled([
        demoteAdmin(admin1Id),
        demoteAdmin(admin2Id),
      ]);

      // Count remaining active admins in real PostgreSQL
      const remainingAdmins = await prisma.user.count({
        where: { id: { in: [admin1Id, admin2Id] }, role: "ADMIN", isActive: true },
      });

      // INVARIANT: At least one admin MUST remain active! It is impossible for both to succeed.
      expect(remainingAdmins).toBeGreaterThanOrEqual(1);

      // At least one transaction must fail or be rejected due to serialization failure or last-admin check
      const rejections = results.filter((r) => r.status === "rejected");
      expect(rejections.length).toBeGreaterThanOrEqual(1);
    } finally {
      await prisma.user.deleteMany({
        where: { id: { in: [admin1Id, admin2Id] } },
      });
    }
  });
});
