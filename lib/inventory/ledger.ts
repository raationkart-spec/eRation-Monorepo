import { MILLI_PER_UNIT } from "./quantity";
import type { Prisma } from "@prisma/client";
import type { ImportRollbackRow } from "./types";

export type StockMovementType =
  | "SALE_ONLINE"
  | "SALE_POS"
  | "SALE_RETURN"
  | "CANCEL_RESTORE"
  | "RESTOCK_PURCHASE"
  | "EXCEL_IMPORT"
  | "IMPORT_ROLLBACK"
  | "MANUAL_ADJUSTMENT"
  | "DAMAGE_SHRINKAGE"
  | "OPENING"
  | "PURCHASE_RETURN";

export interface StockMovementEntry {
  productId: string;
  deltaMilli: number;
  beforeMilli: number;
  afterMilli: number;
  type: StockMovementType;
  referenceId?: string | null;
  reason?: string | null;
  actorId?: string | null;
  storeId?: string;
  batchId?: string | null;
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
      deltaMilli: e.deltaMilli,
      beforeMilli: e.beforeMilli,
      afterMilli: e.afterMilli,
      type: e.type,
      storeId: e.storeId,
      batchId: e.batchId,
      referenceId: e.referenceId ?? null,
      reason: e.reason ? e.reason.trim().slice(0, 240) : null,
      actorId: e.actorId ?? null,
    })),
  });
}

export interface AdjustStockInput {
  productId: string;
  deltaMilli: number;
  type: "RESTOCK_PURCHASE" | "MANUAL_ADJUSTMENT" | "DAMAGE_SHRINKAGE";
  reason: string;
  actorId?: string | null;
  referenceId?: string | null;
  batchId?: string | null;
}

export interface AdjustStockResult {
  product: {
    id: string;
    name: string;
    itemCode: string | null;
    unit: string;
    stockMilli: number;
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
  const { productId, deltaMilli, type, reason, actorId, referenceId, batchId } = input;

  if (!productId || typeof productId !== "string" || !productId.trim()) {
    throw new Error("Product ID is required");
  }
  if (!Number.isInteger(deltaMilli) || deltaMilli === 0) {
    throw new Error("Stock delta must be a non-zero integer in milli-units");
  }
  if (Math.abs(deltaMilli) > 100_000_000) {
    throw new Error("Stock adjustment exceeds maximum single-operation bound (100,000 units)");
  }
  if (type === "RESTOCK_PURCHASE" && deltaMilli < 0) {
    throw new Error("Restock quantity must be positive");
  }
  if (type === "DAMAGE_SHRINKAGE" && deltaMilli > 0) {
    throw new Error("Damage/shrinkage delta must be negative");
  }
  const cleanReason = String(reason || "").trim();
  if (cleanReason.length < 2) {
    throw new Error("A short reason is required for stock adjustments");
  }

  const existing = await tx.product.findUnique({
    where: { id: productId.trim() },
    select: { id: true, name: true, itemCode: true, unit: true, stockMilli: true, storeId: true },
  });

  if (!existing) {
    throw new Error("Product not found");
  }

  if (deltaMilli < 0 && existing.stockMilli + deltaMilli < 0) {
    throw new Error(
      `Cannot reduce "${existing.name}" below 0 (current stock: ${existing.stockMilli}, requested change: ${deltaMilli})`
    );
  }

  // Conditional update when decrementing to prevent concurrent negative stock race
  let afterMilli: number;
  if (deltaMilli < 0) {
    const updated = await tx.product.updateMany({
      where: {
        id: existing.id,
        stockMilli: { gte: Math.abs(deltaMilli) },
      },
      data: {
        stockMilli: { decrement: Math.abs(deltaMilli) },
      },
    });
    if (updated.count === 0) {
      throw new Error(`Insufficient stock for "${existing.name}" due to concurrent update`);
    }
    const updatedProduct = await tx.product.findUniqueOrThrow({
      where: { id: existing.id }, select: { stockMilli: true },
    });
    afterMilli = updatedProduct.stockMilli;
  } else {
    const updatedProduct = await tx.product.update({
      where: { id: existing.id },
      data: { stockMilli: { increment: deltaMilli } },
    });
    afterMilli = updatedProduct.stockMilli;
  }

  const movement: StockMovementEntry = {
    productId: existing.id,
    deltaMilli,
    beforeMilli: afterMilli - deltaMilli,
    afterMilli,
    storeId: existing.storeId,
    type,
    batchId: batchId ?? null,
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
      stockMilli: afterMilli,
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
  const [current] = await tx.$queryRaw<{ stockMilli: number; storeId: string }[]>`
    SELECT "stockMilli", "storeId" FROM "Product" WHERE "id" = ${productId} FOR UPDATE
  `;
  if (!current) throw new Error("Product not found");

  const beforeMilli = current.stockMilli;
  const deltaMilli = change.target - beforeMilli;
  const afterMilli = beforeMilli + deltaMilli;
  const minDelta = change.type === "EXCEL_IMPORT" ? -2_147_483_647 : -2_147_483_648;
  if (!Number.isInteger(deltaMilli) || deltaMilli < minDelta || deltaMilli > 2_147_483_647 ||
      afterMilli < -2_147_483_648 || afterMilli > 2_147_483_647) {
    throw new Error("Stock change exceeds the signed integer range");
  }

  if (deltaMilli !== 0) {
    await tx.product.update({
      where: { id: productId },
      data: { stockMilli: { increment: deltaMilli } },
    });
  }

  if (deltaMilli !== 0 || change.type === "EXCEL_IMPORT") {
    const { type, referenceId, actorId, reason } = change;
    const movement = { productId, deltaMilli, beforeMilli, afterMilli, storeId: current.storeId, type, referenceId, actorId, reason };
    if (movements) movements.push(movement);
    else await recordStockMovements(tx, [movement]);
  }

  return afterMilli;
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
      deltaMilli: (later?.deltaMilli ?? 0) - row.deltaMilli,
      previous,
    });
  }

  const updated = await tx.$queryRaw<{ id: string; beforeMilli: number; storeId: string }[]>`
    WITH changes AS MATERIALIZED (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify([...changes.values()])}::jsonb)
        AS change("productId" text, "deltaMilli" bigint, previous jsonb)
    ),
    locked AS MATERIALIZED (
      SELECT p.id FROM "Product" AS p
      JOIN changes AS c ON p.id = c."productId"
      ORDER BY p.id COLLATE "C"
      FOR UPDATE OF p
    )
    UPDATE "Product" AS p
    SET "stockMilli" = p."stockMilli" + c."deltaMilli",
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
    RETURNING p.id, p."storeId", (p."stockMilli" - c."deltaMilli")::integer AS "beforeMilli"
  `;
  if (updated.length !== changes.size) throw new Error("An imported product no longer exists");

  const stock = new Map(updated.map((product) => [product.id, product]));
  const movements: StockMovementEntry[] = [];
  for (const row of rows) {
    const product = stock.get(row.productId)!;
    const { beforeMilli, storeId } = product;
    const deltaMilli = -row.deltaMilli;
    const afterMilli = beforeMilli + deltaMilli;
    product.beforeMilli = afterMilli;
    if (deltaMilli === 0) continue;

    movements.push({
      productId: row.productId,
      deltaMilli,
      beforeMilli,
      afterMilli,
      storeId,
      type: "IMPORT_ROLLBACK",
      referenceId,
      actorId,
      reason: "Inventory import rolled back",
    });
  }
  await recordStockMovements(tx, movements);
}


export function withLegacyMovement<T extends Pick<StockMovementEntry, "deltaMilli" | "beforeMilli" | "afterMilli">>(movement: T) {
  return {
    ...movement,
    delta: movement.deltaMilli / MILLI_PER_UNIT,
    beforeQty: movement.beforeMilli / MILLI_PER_UNIT,
    afterQty: movement.afterMilli / MILLI_PER_UNIT,
  };
}

/** Updates on-hand stock and its lot, then records the exact before/after balances. */
export async function movePosStock(tx: Prisma.TransactionClient, input: {
  productId: string;
  batchId: string | null;
  deltaMilli: number;
  type: "SALE_POS" | "SALE_RETURN" | "CANCEL_RESTORE" | "DAMAGE_SHRINKAGE";
  referenceId: string;
  actorId: string;
}) {
  const { productId, batchId, deltaMilli } = input;
  const product = await tx.product.update({
    where: { id: productId },
    data: { stockMilli: { increment: deltaMilli } },
    select: { stockMilli: true, storeId: true },
  });
  if (batchId) {
    await tx.batch.update({
      where: { id: batchId, productId },
      data: { qtyMilli: { increment: deltaMilli } },
    });
  }
  await recordStockMovements(tx, [{
    ...input,
    storeId: product.storeId,
    beforeMilli: product.stockMilli - deltaMilli,
    afterMilli: product.stockMilli,
  }]);
}
