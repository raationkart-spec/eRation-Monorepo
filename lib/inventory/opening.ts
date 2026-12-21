import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { recordStockMovements } from "./ledger";

export class OpeningError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface OpeningLine {
  productId: string;
  qtyMilli: number;
  cost: number; // paise per whole unit
  batchNo?: string | null;
  expiryDate?: string | null;
  mrp?: number | null;
}

/**
 * One-time opening stock: sets stock to the counted quantity, avgCost/costPrice to the given cost and
 * writes an OPENING movement. Products that already have an OPENING movement are rejected.
 */
export async function postOpeningStock(lines: OpeningLine[], actorId?: string | null) {
  const ids = lines.map((l) => l.productId);
  if (new Set(ids).size !== ids.length) throw new OpeningError("A product appears more than once");
  const sorted = [...lines].sort((a, b) => (a.productId < b.productId ? -1 : 1));

  return db.$transaction(async (tx: Prisma.TransactionClient) => {
    const done = await tx.stockMovement.findMany({
      where: { productId: { in: ids }, type: "OPENING" }, select: { productId: true }, distinct: ["productId"],
    });
    if (done.length) {
      throw new OpeningError(`Opening stock was already posted for ${done.length} item(s); use stock adjustment instead`, 409);
    }
    const movements = [];
    for (const line of sorted) {
      if (!Number.isInteger(line.qtyMilli) || line.qtyMilli < 0) throw new OpeningError("Opening quantity must be zero or more");
      if (!Number.isInteger(line.cost) || line.cost < 0) throw new OpeningError("Opening cost must be zero or more");
      const [p] = await tx.$queryRaw<{ stockMilli: number; storeId: string; trackBatch: boolean }[]>`
        SELECT "stockMilli", "storeId", "trackBatch" FROM "Product" WHERE "id" = ${line.productId} FOR UPDATE`;
      if (!p) throw new OpeningError("Product not found", 404);

      let batchId: string | null = null;
      if (p.trackBatch && line.qtyMilli > 0) {
        batchId = (await tx.batch.create({
          data: {
            productId: line.productId, batchNo: line.batchNo?.trim() || "OPENING",
            expiryDate: line.expiryDate ? new Date(`${line.expiryDate}T00:00:00Z`) : null,
            mrp: line.mrp ?? 0, costPrice: line.cost, qtyMilli: line.qtyMilli,
          },
        })).id;
      }
      await tx.product.update({
        where: { id: line.productId },
        data: { stockMilli: line.qtyMilli, openingStockMilli: line.qtyMilli, avgCost: line.cost, costPrice: line.cost },
      });
      movements.push({
        productId: line.productId, deltaMilli: line.qtyMilli - p.stockMilli, beforeMilli: p.stockMilli, afterMilli: line.qtyMilli,
        storeId: p.storeId, type: "OPENING" as const, batchId, reason: "Opening stock", actorId,
      });
    }
    await recordStockMovements(tx, movements);
    return { count: movements.length };
  }, { maxWait: 15_000, timeout: 60_000 });
}
