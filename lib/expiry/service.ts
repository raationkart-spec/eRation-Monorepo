import type { Prisma } from "@prisma/client";
import { adjustProductStockAtomic } from "@/lib/inventory/ledger";

export type ExpiryBucketKey = "expired" | "le7d" | "le30d" | "le60d";

export interface ExpiryBatchItem {
  id: string;
  productId: string;
  productName: string;
  itemCode: string | null;
  uom: string;
  isLoose: boolean;
  batchNo: string;
  expiryDate: string;
  daysUntilExpiry: number;
  qtyMilli: number;
  costPrice: number;
  mrp: number;
  valuePaise: number;
  bucket: ExpiryBucketKey;
  hasPurchaseLink: boolean;
  supplierName: string | null;
}

export interface ExpiryBucketSummary {
  key: ExpiryBucketKey;
  label: string;
  count: number;
  totalQtyMilli: number;
  totalValuePaise: number;
  items: ExpiryBatchItem[];
}

export function classifyExpiryBucket(daysUntilExpiry: number): ExpiryBucketKey | null {
  if (daysUntilExpiry < 0) return "expired";
  if (daysUntilExpiry <= 7) return "le7d";
  if (daysUntilExpiry <= 30) return "le30d";
  if (daysUntilExpiry <= 60) return "le60d";
  return null;
}

export function istTodayStart(now = new Date()): Date {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const y = istNow.getUTCFullYear();
  const m = istNow.getUTCMonth();
  const d = istNow.getUTCDate();
  return new Date(Date.UTC(y, m, d));
}

export async function getExpiryBuckets(
  db: Prisma.TransactionClient | any,
  now = new Date()
): Promise<Record<ExpiryBucketKey, ExpiryBucketSummary>> {
  const today = istTodayStart(now);
  const maxDate = new Date(today.getTime() + 60 * 24 * 60 * 60 * 1000);

  const batches = await db.batch.findMany({
    where: {
      qtyMilli: { gt: 0 },
      expiryDate: { not: null, lte: maxDate },
    },
    orderBy: { expiryDate: "asc" },
    include: {
      product: {
        select: {
          id: true,
          name: true,
          itemCode: true,
          uom: true,
          isLoose: true,
        },
      },
      purchaseItems: {
        take: 1,
        include: {
          purchase: {
            select: {
              id: true,
              supplier: { select: { name: true } },
            },
          },
        },
      },
    },
  });

  const buckets: Record<ExpiryBucketKey, ExpiryBucketSummary> = {
    expired: { key: "expired", label: "Expired", count: 0, totalQtyMilli: 0, totalValuePaise: 0, items: [] },
    le7d: { key: "le7d", label: "Expiring ≤ 7 days", count: 0, totalQtyMilli: 0, totalValuePaise: 0, items: [] },
    le30d: { key: "le30d", label: "Expiring ≤ 30 days", count: 0, totalQtyMilli: 0, totalValuePaise: 0, items: [] },
    le60d: { key: "le60d", label: "Expiring ≤ 60 days", count: 0, totalQtyMilli: 0, totalValuePaise: 0, items: [] },
  };

  for (const b of batches) {
    if (!b.expiryDate) continue;
    const expDay = new Date(
      Date.UTC(
        b.expiryDate.getUTCFullYear(),
        b.expiryDate.getUTCMonth(),
        b.expiryDate.getUTCDate()
      )
    );
    const daysUntilExpiry = Math.round(
      (expDay.getTime() - today.getTime()) / (24 * 60 * 60 * 1000)
    );
    const bucketKey = classifyExpiryBucket(daysUntilExpiry);
    if (!bucketKey) continue;

    const valuePaise = Math.round((b.qtyMilli * b.costPrice) / 1000);
    const purchaseLink = b.purchaseItems?.[0];

    const item: ExpiryBatchItem = {
      id: b.id,
      productId: b.productId,
      productName: b.product.name,
      itemCode: b.product.itemCode,
      uom: b.product.uom,
      isLoose: b.product.isLoose,
      batchNo: b.batchNo,
      expiryDate: expDay.toISOString().slice(0, 10),
      daysUntilExpiry,
      qtyMilli: b.qtyMilli,
      costPrice: b.costPrice,
      mrp: b.mrp,
      valuePaise,
      bucket: bucketKey,
      hasPurchaseLink: Boolean(purchaseLink),
      supplierName: purchaseLink?.purchase?.supplier?.name ?? null,
    };

    const bucket = buckets[bucketKey];
    bucket.count += 1;
    bucket.totalQtyMilli += b.qtyMilli;
    bucket.totalValuePaise += valuePaise;
    bucket.items.push(item);
  }

  return buckets;
}

/**
 * Marks a batch (or partial qty of a batch) as damaged/expired shrinkage.
 * Decrements Batch.qtyMilli and posts a DAMAGE_SHRINKAGE ledger movement on Product.
 */
export async function markBatchDamaged(
  tx: Prisma.TransactionClient,
  params: {
    batchId: string;
    qtyMilli?: number;
    reason?: string;
    actorId?: string | null;
  }
) {
  const { batchId, qtyMilli, reason, actorId } = params;

  const batch = await tx.batch.findUnique({
    where: { id: batchId },
    include: { product: { select: { id: true, name: true } } },
  });
  if (!batch) {
    throw new Error("Batch not found");
  }
  if (batch.qtyMilli <= 0) {
    throw new Error("Batch has no remaining quantity");
  }

  const targetQty = qtyMilli ?? batch.qtyMilli;
  if (!Number.isInteger(targetQty) || targetQty <= 0 || targetQty > batch.qtyMilli) {
    throw new Error("Invalid damaged quantity");
  }

  const updated = await tx.batch.updateMany({
    where: { id: batchId, qtyMilli: { gte: targetQty } },
    data: { qtyMilli: { decrement: targetQty } },
  });
  if (updated.count === 0) {
    throw new Error("Insufficient batch quantity due to concurrent update");
  }

  const ledgerResult = await adjustProductStockAtomic(tx, {
    productId: batch.productId,
    deltaMilli: -targetQty,
    type: "DAMAGE_SHRINKAGE",
    reason: reason?.trim() || `Damaged/expired batch ${batch.batchNo}`,
    actorId: actorId ?? null,
    referenceId: batch.id,
    batchId: batch.id,
  });

  await tx.auditLog.create({
    data: {
      actorId: actorId ?? null,
      action: "BATCH_MARK_DAMAGED",
      entity: "Batch",
      entityId: batch.id,
      before: { qtyMilli: batch.qtyMilli },
      after: { qtyMilli: batch.qtyMilli - targetQty, damagedQtyMilli: targetQty },
    },
  });

  return {
    batchId: batch.id,
    productId: batch.productId,
    damagedQtyMilli: targetQty,
    remainingBatchQtyMilli: batch.qtyMilli - targetQty,
    productStockMilli: ledgerResult.product.stockMilli,
  };
}

/**
 * Creates a draft PurchaseReturn for an expiring/expired batch when a PurchaseItem link exists.
 * If the batch has no PurchaseItem link, logs a RETURN_TO_SUPPLIER_MARKED audit entry.
 * TODO: When standalone PurchaseReturn without a purchaseId is supported, create a full draft return for unlinked batches.
 */
export async function returnBatchToSupplier(
  tx: Prisma.TransactionClient,
  params: {
    batchId: string;
    qtyMilli?: number;
    note?: string;
    actorId?: string | null;
  }
) {
  const { batchId, qtyMilli, note, actorId } = params;

  const batch = await tx.batch.findUnique({
    where: { id: batchId },
    include: {
      purchaseItems: {
        take: 1,
        include: { purchase: { select: { id: true, supplierId: true } } },
      },
    },
  });
  if (!batch) throw new Error("Batch not found");
  if (batch.qtyMilli <= 0) throw new Error("Batch has no remaining quantity");

  const targetQty = qtyMilli ?? batch.qtyMilli;
  if (!Number.isInteger(targetQty) || targetQty <= 0 || targetQty > batch.qtyMilli) {
    throw new Error("Invalid return quantity");
  }

  const purchaseItem = batch.purchaseItems[0];
  let purchaseReturnId: string | null = null;

  if (purchaseItem) {
    const lineTotal = Math.round((targetQty * purchaseItem.rate) / 1000);
    const pr = await tx.purchaseReturn.create({
      data: {
        purchaseId: purchaseItem.purchaseId,
        total: lineTotal,
        status: "DRAFT",
        note: note?.trim() || `Expiry return for batch ${batch.batchNo}`,
        items: {
          create: {
            purchaseItemId: purchaseItem.id,
            qtyMilli: targetQty,
            rate: purchaseItem.rate,
          },
        },
      },
    });
    purchaseReturnId = pr.id;
  }

  await tx.auditLog.create({
    data: {
      actorId: actorId ?? null,
      action: purchaseReturnId ? "BATCH_RETURN_DRAFT_CREATED" : "BATCH_RETURN_MARKED",
      entity: "Batch",
      entityId: batch.id,
      before: { qtyMilli: batch.qtyMilli },
      after: {
        returnQtyMilli: targetQty,
        purchaseReturnId,
        note: note?.trim() || null,
      },
    },
  });

  return {
    batchId: batch.id,
    purchaseReturnId,
    status: purchaseReturnId ? "DRAFT_PURCHASE_RETURN_CREATED" : "MARKED_FOR_RETURN",
  };
}
