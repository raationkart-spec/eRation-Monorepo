import type { Prisma } from "@prisma/client";
import { MILLI_PER_UNIT } from "./quantity";
import { reverseImportStockBatch } from "./ledger";
import type { ImportRollbackRow, ProductSnapshot } from "./types";

export const IMPORT_BATCH_SIZE = 200;

export function readLegacyRollbackRows(
  summary: Prisma.JsonValue,
  expectedCount: number
): ImportRollbackRow[] | null {
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) return null;
  const snapshots = summary.snapshots as unknown as ProductSnapshot[];
  if (!Array.isArray(snapshots) || snapshots.length !== expectedCount) return null;

  const rows: ImportRollbackRow[] = [];
  for (const snapshot of snapshots) {
    const productId = snapshot.productId || snapshot.id;
    const before = snapshot.previousStockQty ?? snapshot.stockQty;
    if (!productId || before === undefined || !Number.isInteger(snapshot.newStockQty) ||
        !["CREATED", "UPDATED"].includes(snapshot.action ?? "")) return null;

    rows.push({
      productId,
      deltaMilli: (snapshot.newStockQty - before) * MILLI_PER_UNIT,
      previous: snapshot.action === "CREATED" ? null : {
        name: snapshot.previousName || snapshot.name || snapshot.slug,
        mrp: snapshot.previousMrp ?? snapshot.mrp ?? 0,
        price: snapshot.previousPrice ?? snapshot.price ?? 0,
        itemCode: snapshot.previousItemCode ?? snapshot.itemCode ?? null,
        barcode: snapshot.previousBarcode ?? snapshot.barcode ?? null,
        isActive: snapshot.previousIsActive ?? snapshot.isActive ?? true,
      },
    });
  }
  return rows;
}

export async function rollbackImportStock(
  tx: Prisma.TransactionClient,
  rows: ImportRollbackRow[],
  importId: string,
  actorId?: string | null
): Promise<void> {
  // Reverse rows for the same product, while locking different products in sale order.
  const ordered = [...rows].reverse().sort((a, b) => a.productId.localeCompare(b.productId));
  for (let start = 0; start < ordered.length; start += IMPORT_BATCH_SIZE) {
    await reverseImportStockBatch(
      tx, ordered.slice(start, start + IMPORT_BATCH_SIZE), importId, actorId
    );
  }
}
