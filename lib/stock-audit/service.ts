import type { Prisma } from "@prisma/client";
import { recordStockMovements, type StockMovementEntry } from "@/lib/inventory/ledger";

export interface AuditVarianceInput {
  systemQtyMilliAtCount: number;
  countedQtyMilli: number;
  avgCostPaise: number | null | undefined;
}

export interface AuditVarianceResult {
  deltaMilli: number;
  unitCostPaise: number;
  variancePaise: number;
  absVariancePaise: number;
}

/**
 * Computes stock audit variance in milli-units and paise (at product avgCost).
 */
export function computeAuditLineVariance(
  input: AuditVarianceInput
): AuditVarianceResult {
  const deltaMilli = input.countedQtyMilli - input.systemQtyMilliAtCount;
  const unitCostPaise = input.avgCostPaise ?? 0;
  const variancePaise = Math.round((deltaMilli * unitCostPaise) / 1000) || 0;
  return {
    deltaMilli,
    unitCostPaise,
    variancePaise,
    absVariancePaise: Math.abs(variancePaise),
  };
}

export interface ApplyStockAuditResult {
  alreadyApplied: boolean;
  auditId: string;
  status: string;
  appliedLines: number;
  adjustedLines: number;
  totalDeltaMilli: number;
}

/**
 * Applies a StockAudit inside a Prisma transaction:
 * - Locks the StockAudit row for idempotency.
 * - Computes delta = countedQtyMilli - systemQtyMilliAtCount per line.
 * - Locks Product rows in deterministic ID order, applies deltaMilli to stockMilli,
 *   and posts bulk MANUAL_ADJUSTMENT rows to StockMovement via recordStockMovements.
 * - Marks StockAudit as APPLIED and records an AuditLog entry.
 */
export async function applyStockAudit(
  tx: Prisma.TransactionClient,
  params: {
    auditId: string;
    actorId: string;
    ip?: string | null;
  }
): Promise<ApplyStockAuditResult> {
  const { auditId, actorId, ip } = params;

  const [lockedAudit] = await tx.$queryRaw<
    Array<{ id: string; status: string; storeId: string }>
  >`
    SELECT "id", "status"::text AS "status", "storeId"
    FROM "StockAudit"
    WHERE "id" = ${auditId}
    FOR UPDATE
  `;

  if (!lockedAudit) {
    throw new StockAuditError("Stock audit not found", 404);
  }

  if (lockedAudit.status === "APPLIED") {
    const lineCount = await tx.stockAuditLine.count({ where: { auditId } });
    return {
      alreadyApplied: true,
      auditId,
      status: "APPLIED",
      appliedLines: lineCount,
      adjustedLines: 0,
      totalDeltaMilli: 0,
    };
  }

  if (lockedAudit.status === "CANCELLED") {
    throw new StockAuditError("Cannot apply a cancelled stock audit", 400);
  }

  const lines = await tx.stockAuditLine.findMany({
    where: { auditId },
    orderBy: { productId: "asc" },
    select: {
      id: true,
      productId: true,
      systemQtyMilliAtCount: true,
      countedQtyMilli: true,
    },
  });

  const linesWithDelta = lines
    .map((line) => ({
      ...line,
      deltaMilli: line.countedQtyMilli - line.systemQtyMilliAtCount,
    }))
    .filter((line) => line.deltaMilli !== 0);

  let totalDeltaMilli = 0;

  if (linesWithDelta.length > 0) {
    const productIds = linesWithDelta.map((l) => l.productId);
    const lockedProducts = await tx.$queryRaw<
      Array<{ id: string; stockMilli: number; storeId: string }>
    >`
      SELECT "id", "stockMilli", "storeId"
      FROM "Product"
      WHERE "id" = ANY(${productIds}::text[])
      ORDER BY "id" COLLATE "C"
      FOR UPDATE
    `;

    const productMap = new Map(lockedProducts.map((p) => [p.id, p]));
    const movements: StockMovementEntry[] = [];

    for (const line of linesWithDelta) {
      const product = productMap.get(line.productId);
      if (!product) {
        throw new StockAuditError(`Product ${line.productId} not found`, 404);
      }

      const beforeMilli = product.stockMilli;
      const afterMilli = beforeMilli + line.deltaMilli;
      totalDeltaMilli += line.deltaMilli;

      await tx.product.update({
        where: { id: product.id },
        data: { stockMilli: afterMilli },
      });

      movements.push({
        productId: product.id,
        deltaMilli: line.deltaMilli,
        beforeMilli,
        afterMilli,
        storeId: product.storeId,
        type: "MANUAL_ADJUSTMENT",
        referenceId: auditId,
        reason: `Stock audit ${auditId}`,
        actorId,
      });
    }

    await recordStockMovements(tx, movements);
  }

  await tx.stockAudit.update({
    where: { id: auditId },
    data: {
      status: "APPLIED",
      appliedById: actorId,
      appliedAt: new Date(),
    },
  });

  await tx.auditLog.create({
    data: {
      actorId,
      action: "STOCK_AUDIT_APPLIED",
      entity: "StockAudit",
      entityId: auditId,
      before: { status: lockedAudit.status },
      after: {
        status: "APPLIED",
        lineCount: lines.length,
        adjustedLines: linesWithDelta.length,
        totalDeltaMilli,
      },
      ip: ip ?? null,
    },
  });

  return {
    alreadyApplied: false,
    auditId,
    status: "APPLIED",
    appliedLines: lines.length,
    adjustedLines: linesWithDelta.length,
    totalDeltaMilli,
  };
}

export class StockAuditError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
