import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { applyStockAudit } from "@/lib/stock-audit/service";
import { markBatchDamaged } from "@/lib/expiry/service";

const testId = vi.hoisted(() => `audit-exp-${crypto.randomUUID()}`);

vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return { db: new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL }) };
});

const testUrl = process.env.TEST_DATABASE_URL;
const safeTestDb =
  !!testUrl &&
  !/prod/i.test(testUrl) &&
  /localhost|127\.0\.0\.1|test/i.test(testUrl);

describe.skipIf(!safeTestDb)("Stock audit & expiry integration on PostgreSQL", () => {
  let productId = "";
  let batchId = "";

  beforeAll(async () => {
    await db.user.create({
      data: { id: testId, role: "MANAGER", name: "Audit Manager" },
    });
    await db.category.create({
      data: { slug: testId, name: "Audit Test Cat", emoji: "📦" },
    });
    const product = await db.product.create({
      data: {
        id: `${testId}-prod`,
        name: "Audit Test Dal",
        slug: `${testId}-dal`,
        categorySlug: testId,
        unit: "1 kg",
        uom: "KG",
        isLoose: true,
        qtyStepMilli: 250,
        mrp: 15000,
        price: 14000,
        avgCost: 11000,
        stockMilli: 10_000,
        openingStockMilli: 10_000,
        emoji: "🌾",
      },
    });
    productId = product.id;

    const batch = await db.batch.create({
      data: {
        id: `${testId}-batch`,
        productId,
        batchNo: "B-EXP-01",
        expiryDate: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
        mrp: 15000,
        costPrice: 11000,
        qtyMilli: 3_000,
      },
    });
    batchId = batch.id;
  });

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { actorId: testId } });
    await db.stockMovement.deleteMany({ where: { productId } });
    await db.stockAuditLine.deleteMany({ where: { productId } });
    await db.stockAudit.deleteMany({ where: { createdById: testId } });
    await db.batch.deleteMany({ where: { productId } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { slug: testId } });
    await db.user.deleteMany({ where: { id: testId } });
    await db.$disconnect();
  });

  it("preserves sales made between count and apply, and apply is idempotent", async () => {
    const audit = await db.stockAudit.create({
      data: {
        title: "Cycle Count",
        scope: "ALL",
        status: "COUNTING",
        createdById: testId,
      },
    });

    // At count time, system stock is 10,000 (10 kg). Physical count is 8,000 (8 kg).
    await db.stockAuditLine.create({
      data: {
        auditId: audit.id,
        productId,
        systemQtyMilliAtCount: 10_000,
        countedQtyMilli: 8_000,
        countedById: testId,
      },
    });

    // A sale of 2,000 (2 kg) happens AFTER the count, BEFORE apply.
    await db.product.update({
      where: { id: productId },
      data: { stockMilli: { decrement: 2_000 } },
    });

    // Apply audit -> delta = 8,000 - 10,000 = -2,000 -> final stock = 8,000 - 2,000 = 6,000 (counted - sold-after-count)
    const firstApply = await db.$transaction((tx) =>
      applyStockAudit(tx, { auditId: audit.id, actorId: testId })
    );
    expect(firstApply.alreadyApplied).toBe(false);
    expect(firstApply.adjustedLines).toBe(1);
    expect(firstApply.totalDeltaMilli).toBe(-2_000);

    const afterFirst = await db.product.findUniqueOrThrow({
      where: { id: productId },
      select: { stockMilli: true },
    });
    expect(afterFirst.stockMilli).toBe(6_000);

    // Idempotent second apply -> no stock change, no duplicate StockMovement
    const secondApply = await db.$transaction((tx) =>
      applyStockAudit(tx, { auditId: audit.id, actorId: testId })
    );
    expect(secondApply.alreadyApplied).toBe(true);
    expect(secondApply.adjustedLines).toBe(0);

    const afterSecond = await db.product.findUniqueOrThrow({
      where: { id: productId },
      select: { stockMilli: true },
    });
    expect(afterSecond.stockMilli).toBe(6_000);

    const auditMovements = await db.stockMovement.findMany({
      where: { productId, referenceId: audit.id, type: "MANUAL_ADJUSTMENT" },
    });
    expect(auditMovements).toHaveLength(1);
    expect(auditMovements[0].deltaMilli).toBe(-2_000);
  });

  it("markBatchDamaged reduces both Batch.qtyMilli and Product.stockMilli", async () => {
    const beforeProduct = await db.product.findUniqueOrThrow({
      where: { id: productId },
      select: { stockMilli: true },
    });

    const result = await db.$transaction((tx) =>
      markBatchDamaged(tx, {
        batchId,
        qtyMilli: 1_500,
        reason: "Expired stock write-off",
        actorId: testId,
      })
    );

    expect(result.damagedQtyMilli).toBe(1_500);
    expect(result.remainingBatchQtyMilli).toBe(1_500);
    expect(result.productStockMilli).toBe(beforeProduct.stockMilli - 1_500);

    const batch = await db.batch.findUniqueOrThrow({
      where: { id: batchId },
      select: { qtyMilli: true },
    });
    expect(batch.qtyMilli).toBe(1_500);

    const damageMovement = await db.stockMovement.findFirst({
      where: { productId, batchId, type: "DAMAGE_SHRINKAGE" },
    });
    expect(damageMovement).not.toBeNull();
    expect(damageMovement?.deltaMilli).toBe(-1_500);
  });
});
