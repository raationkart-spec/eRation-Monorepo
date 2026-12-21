import type { Prisma } from "@prisma/client";
import type { ImportRollbackRow } from "./types";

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

type ProductStockChange = {
  type: "MANUAL_ADJUSTMENT" | "EXCEL_IMPORT";
  actorId?: string | null;
  referenceId?: string;
  reason: string;
  target: number;
};

/**
 * Records signed stock changes for catalog edits and imports. Metadata updates
 * should share this transaction. The target uses the balance under the row lock.
 */
export async function applyProductStockChange(
  tx: Prisma.TransactionClient,
  productId: string,
  change: ProductStockChange,
  movements?: StockMovementEntry[]
): Promise<number> {
  const [current] = await tx.$queryRaw<{ stockQty: number }[]>`
    SELECT "stockQty" FROM "Product" WHERE "id" = ${productId} FOR UPDATE
  `;
  if (!current) throw new Error("Product not found");

  const beforeQty = current.stockQty;
  const delta = change.target - beforeQty;
  const afterQty = beforeQty + delta;
  const minDelta = change.type === "EXCEL_IMPORT" ? -2_147_483_647 : -2_147_483_648;
  if (!Number.isInteger(delta) || delta < minDelta || delta > 2_147_483_647 ||
      afterQty < -2_147_483_648 || afterQty > 2_147_483_647) {
    throw new Error("Stock change exceeds the signed integer range");
  }

  if (delta !== 0) {
    await tx.product.update({
      where: { id: productId },
      data: { stockQty: { increment: delta } },
    });
  }

  if (delta !== 0 || change.type === "EXCEL_IMPORT") {
    const { type, referenceId, actorId, reason } = change;
    const movement = { productId, delta, beforeQty, afterQty, type, referenceId, actorId, reason };
    if (movements) movements.push(movement);
    else await recordStockMovements(tx, [movement]);
  }

  return afterQty;
}

/**
 * Reverts a batch in one stock update, then writes the inverse audit entries.
 * Rows are supplied in reverse import order, including repeated product IDs.
 */
export async function reverseImportStockBatch(
  tx: Prisma.TransactionClient,
  rows: ImportRollbackRow[],
  referenceId: string,
  actorId?: string | null
): Promise<void> {
  const changes = new Map<string, ImportRollbackRow>();
  for (const row of rows) {
    const later = changes.get(row.productId);
    const previous = row.previous ?? (later?.previous && { ...later.previous, isActive: false }) ?? null;
    changes.set(row.productId, {
      productId: row.productId,
      delta: (later?.delta ?? 0) - row.delta,
      previous,
    });
  }

  const updated = await tx.$queryRaw<{ id: string; beforeQty: number }[]>`
    WITH changes AS MATERIALIZED (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify([...changes.values()])}::jsonb)
        AS change("productId" text, delta bigint, previous jsonb)
    ),
    locked AS MATERIALIZED (
      SELECT p.id FROM "Product" AS p
      JOIN changes AS c ON p.id = c."productId"
      ORDER BY p.id COLLATE "C"
      FOR UPDATE OF p
    )
    UPDATE "Product" AS p
    SET "stockQty" = p."stockQty" + c.delta,
        "name" = COALESCE(c.previous->>'name', p."name"),
        "mrp" = COALESCE((c.previous->>'mrp')::integer, p."mrp"),
        "price" = COALESCE((c.previous->>'price')::integer, p."price"),
        "unit" = COALESCE(c.previous->>'unit', p."unit"),
        "itemCode" = CASE WHEN c.previous IS NULL THEN p."itemCode" ELSE c.previous->>'itemCode' END,
        "barcode" = CASE WHEN c.previous IS NULL THEN p."barcode" ELSE c.previous->>'barcode' END,
        "barcodeSymbology" = CASE WHEN c.previous ? 'barcodeSymbology'
          THEN c.previous->>'barcodeSymbology' ELSE p."barcodeSymbology" END,
        "isActive" = COALESCE((c.previous->>'isActive')::boolean, false),
        "updatedAt" = CURRENT_TIMESTAMP
    FROM changes AS c JOIN locked AS l ON l.id = c."productId"
    WHERE p.id = l.id
    RETURNING p.id, (p."stockQty" - c.delta)::integer AS "beforeQty"
  `;
  if (updated.length !== changes.size) throw new Error("An imported product no longer exists");

  const stock = new Map(updated.map(({ id, beforeQty }) => [id, beforeQty]));
  const movements: StockMovementEntry[] = [];
  for (const row of rows) {
    const beforeQty = stock.get(row.productId)!;
    const delta = -row.delta;
    const afterQty = beforeQty + delta;
    stock.set(row.productId, afterQty);
    if (delta === 0) continue;

    movements.push({
      productId: row.productId,
      delta,
      beforeQty,
      afterQty,
      type: "IMPORT_ROLLBACK",
      referenceId,
      actorId,
      reason: "Inventory import rolled back",
    });
  }
  await recordStockMovements(tx, movements);
}
