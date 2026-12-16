import type { Prisma } from "@prisma/client";

export type StockMovementType =
  | "SALE_ONLINE"
  | "SALE_POS"
  | "CANCEL_RESTORE"
  | "RESTOCK_PURCHASE"
  | "EXCEL_IMPORT"
  | "IMPORT_ROLLBACK"
  | "MANUAL_ADJUSTMENT"
  | "DAMAGE_SHRINKAGE";

export interface StockMovementEntry {
  productId: string;
  delta: number;
  beforeQty: number;
  afterQty: number;
  type: StockMovementType;
  referenceId?: string | null;
  reason?: string | null;
  actorId?: string | null;
}

/**
 * Persists immutable StockMovement audit rows inside an active Prisma transaction.
 * Gracefully skips only if a legacy test mock does not expose `tx.stockMovement`.
 */
export async function recordStockMovements(
  tx: Prisma.TransactionClient,
  entries: StockMovementEntry[]
): Promise<void> {
  if (!entries.length) return;
  const stockMovementClient = (tx as any).stockMovement;
  if (!stockMovementClient || typeof stockMovementClient.createMany !== "function") {
    return;
  }

  await stockMovementClient.createMany({
    data: entries.map((e) => ({
      productId: e.productId,
      delta: e.delta,
      beforeQty: e.beforeQty,
      afterQty: e.afterQty,
      type: e.type,
      referenceId: e.referenceId ?? null,
      reason: e.reason ? e.reason.trim().slice(0, 240) : null,
      actorId: e.actorId ?? null,
    })),
  });
}

export interface AdjustStockInput {
  productId: string;
  delta: number;
  type: "RESTOCK_PURCHASE" | "MANUAL_ADJUSTMENT" | "DAMAGE_SHRINKAGE";
  reason: string;
  actorId?: string | null;
  referenceId?: string | null;
}

export interface AdjustStockResult {
  product: {
    id: string;
    name: string;
    itemCode: string | null;
    unit: string;
    stockQty: number;
  };
  movement: StockMovementEntry;
}

/**
 * Atomically adjusts a single product's inventory and logs an immutable StockMovement entry.
 * Prevents stock from dropping below 0 on manual adjustments or shrinkage.
 */
export async function adjustProductStockAtomic(
  tx: Prisma.TransactionClient,
  input: AdjustStockInput
): Promise<AdjustStockResult> {
  const { productId, delta, type, reason, actorId, referenceId } = input;

  if (!productId || typeof productId !== "string" || !productId.trim()) {
    throw new Error("Product ID is required");
  }
  if (!Number.isInteger(delta) || delta === 0) {
    throw new Error("Stock delta must be a non-zero integer");
  }
  if (Math.abs(delta) > 100_000) {
    throw new Error("Stock adjustment exceeds maximum single-operation bound (100,000)");
  }
  if (type === "RESTOCK_PURCHASE" && delta < 0) {
    throw new Error("Restock quantity must be positive");
  }
  if (type === "DAMAGE_SHRINKAGE" && delta > 0) {
    throw new Error("Damage/shrinkage delta must be negative");
  }
  const cleanReason = String(reason || "").trim();
  if (cleanReason.length < 2) {
    throw new Error("A short reason is required for stock adjustments");
  }

  const existing = await tx.product.findUnique({
    where: { id: productId.trim() },
    select: { id: true, name: true, itemCode: true, unit: true, stockQty: true },
  });

  if (!existing) {
    throw new Error("Product not found");
  }

  const beforeQty = existing.stockQty;
  const afterQty = beforeQty + delta;

  if (delta < 0 && afterQty < 0) {
    throw new Error(
      `Cannot reduce "${existing.name}" below 0 (current stock: ${beforeQty}, requested change: ${delta})`
    );
  }

  // Conditional update when decrementing to prevent concurrent negative stock race
  if (delta < 0) {
    const updated = await tx.product.updateMany({
      where: {
        id: existing.id,
        stockQty: { gte: Math.abs(delta) },
      },
      data: {
        stockQty: { decrement: Math.abs(delta) },
      },
    });
    if (updated.count === 0) {
      throw new Error(`Insufficient stock for "${existing.name}" due to concurrent update`);
    }
  } else {
    await tx.product.update({
      where: { id: existing.id },
      data: { stockQty: { increment: delta } },
    });
  }

  const movement: StockMovementEntry = {
    productId: existing.id,
    delta,
    beforeQty,
    afterQty,
    type,
    referenceId: referenceId ?? null,
    reason: cleanReason.slice(0, 240),
    actorId: actorId ?? null,
  };

  await recordStockMovements(tx, [movement]);

  return {
    product: {
      id: existing.id,
      name: existing.name,
      itemCode: existing.itemCode,
      unit: existing.unit,
      stockQty: afterQty,
    },
    movement,
  };
}
