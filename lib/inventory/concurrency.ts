import type { Prisma } from "@prisma/client";
import { recordStockMovements, type StockMovementEntry } from "@/lib/inventory/ledger";

export class InsufficientStockError extends Error {
  public productId: string;
  public available: number;
  public requested: number;

  constructor(productName: string, productId: string, available: number, requested: number) {
    super(
      `Insufficient stock for "${productName}". Available: ${Math.max(0, available)}, requested: ${requested}`
    );
    this.name = "InsufficientStockError";
    this.productId = productId;
    this.available = Math.max(0, available);
    this.requested = requested;
  }
}

export interface InventoryItemRequest {
  productId: string;
  quantity: number;
}

export interface CatalogProductSummary {
  id: string;
  name: string;
  unit: string;
  emoji: string | null;
  imageUrl: string | null;
  price: number;
  mrp: number;
  stockQty: number;
  isActive: boolean;
  categorySlug: string;
}

export interface DeductInventoryResult {
  products: Map<string, CatalogProductSummary>;
  aggregatedItems: InventoryItemRequest[];
}

/**
 * Normalizes and aggregates inventory item requests.
 * Groups duplicate product IDs, verifies quantities are positive integers,
 * and sorts IDs deterministically (ascending) to guarantee consistent row lock ordering.
 */
export function aggregateItemRequests(items: InventoryItemRequest[]): InventoryItemRequest[] {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("Order must contain at least one item");
  }

  if (items.length > 100) {
    throw new Error("Order cannot exceed 100 cart lines");
  }

  const totals = new Map<string, number>();
  let totalOrderQuantity = 0;

  for (const item of items) {
    if (!item.productId || typeof item.productId !== "string" || item.productId.trim().length === 0) {
      throw new Error("Invalid product ID in item request");
    }
    const cleanId = item.productId.trim();
    const qty = Number(item.quantity);
    if (!Number.isInteger(qty) || qty <= 0) {
      throw new Error(`Quantity for product ${cleanId} must be a positive integer`);
    }
    if (qty > 10_000) {
      throw new Error(`Quantity for product ${cleanId} exceeds maximum allowed limit (10000)`);
    }

    const currentTotal = (totals.get(cleanId) || 0) + qty;
    if (currentTotal > 10_000) {
      throw new Error(`Aggregated quantity for product ${cleanId} exceeds maximum allowed limit (10000)`);
    }
    totals.set(cleanId, currentTotal);

    totalOrderQuantity += qty;
    if (totalOrderQuantity > 50_000) {
      throw new Error("Total order quantity exceeds maximum allowed limit (50000)");
    }
  }

  // Sort by productId ascending to enforce deterministic lock acquisition order
  return Array.from(totals.entries())
    .map(([productId, quantity]) => ({ productId, quantity }))
    .sort((a, b) => a.productId.localeCompare(b.productId));
}

/**
 * Atomically deducts inventory within an interactive Prisma transaction.
 *
 * Guarantees:
 * 1. Single batch-fetch: Fetches all catalog products in one query.
 * 2. Deterministic order: Locks and mutates rows in sorted productId order.
 * 3. Conditional decrement: Update succeeds only if stockQty >= requested quantity.
 * 4. Fast abort: Throws InsufficientStockError immediately if any item lacks stock,
 *    triggering atomic transaction rollback.
 * 5. Returns fetched catalog records so caller does not need duplicate DB roundtrips.
 */
export async function deductInventoryAtomic(
  tx: Prisma.TransactionClient,
  items: InventoryItemRequest[]
): Promise<DeductInventoryResult> {
  const aggregatedItems = aggregateItemRequests(items);
  const productIds = aggregatedItems.map((i) => i.productId);

  // 1. Batch fetch catalog products in one roundtrip
  const catalogList = (await tx.product.findMany({
    where: { id: { in: productIds } },
    select: {
      id: true,
      name: true,
      unit: true,
      emoji: true,
      imageUrl: true,
      price: true,
      mrp: true,
      stockQty: true,
      isActive: true,
      categorySlug: true,
    },
  })) as CatalogProductSummary[];

  const productMap = new Map<string, CatalogProductSummary>(
    catalogList.map((p) => [p.id, p])
  );

  // 2. Validate all products exist and are active
  for (const item of aggregatedItems) {
    const product = productMap.get(item.productId);
    if (!product) {
      throw new Error(`Product "${item.productId}" is not available in our catalog`);
    }
    if (!product.isActive) {
      throw new Error(`Product "${product.name}" is currently inactive`);
    }
    if (product.stockQty < item.quantity) {
      throw new InsufficientStockError(
        product.name,
        product.id,
        product.stockQty,
        item.quantity
      );
    }
  }

  // 3. Atomically decrement stock in deterministic sorted order
  for (const item of aggregatedItems) {
    const product = productMap.get(item.productId)!;

    const updateResult = await tx.product.updateMany({
      where: {
        id: item.productId,
        stockQty: { gte: item.quantity },
      },
      data: {
        stockQty: { decrement: item.quantity },
      },
    });

    if (updateResult.count === 0) {
      // Fetch fresh stock to construct accurate client error
      const fresh = await tx.product.findUnique({
        where: { id: item.productId },
        select: { stockQty: true, name: true },
      });
      throw new InsufficientStockError(
        fresh?.name || product.name,
        item.productId,
        fresh?.stockQty ?? 0,
        item.quantity
      );
    }
  }

  return {
    products: productMap,
    aggregatedItems,
  };
}

/**
 * Restores inventory atomically within a transaction (e.g. on order cancellation).
 * Aggregates duplicate lines and sorts deterministically to prevent deadlocks.
 */
export async function restoreInventoryAtomic(
  tx: Prisma.TransactionClient,
  items: InventoryItemRequest[],
  ledgerMeta?: { referenceId?: string; reason?: string; actorId?: string | null }
): Promise<void> {
  const aggregatedItems = aggregateItemRequests(items);
  const movements: StockMovementEntry[] = [];

  for (const item of aggregatedItems) {
    const updated = await tx.product.update({
      where: { id: item.productId },
      data: { stockQty: { increment: item.quantity } },
    });
    const afterQty = typeof (updated as any)?.stockQty === "number" ? (updated as any).stockQty : item.quantity;
    movements.push({
      productId: item.productId,
      delta: item.quantity,
      beforeQty: afterQty - item.quantity,
      afterQty,
      type: "CANCEL_RESTORE",
      referenceId: ledgerMeta?.referenceId ?? null,
      reason: ledgerMeta?.reason ?? "Order cancellation stock restore",
      actorId: ledgerMeta?.actorId ?? null,
    });
  }

  await recordStockMovements(tx, movements);
}

/**
 * Detects retryable PostgreSQL error codes:
 * - 40P01: Deadlock detected
 * - 40001: Serialization failure / concurrency conflict
 */
export function isRetryableDatabaseError(error: any): boolean {
  if (!error) return false;
  const message = String(error.message || "");
  const code = error.code || error.meta?.code;

  return (
    code === "40P01" ||
    code === "40001" ||
    code === "P2034" || // Prisma transaction conflict / serialization failure
    message.includes("deadlock detected") ||
    message.includes("could not serialize access") ||
    message.includes("WriteConflict") ||
    message.includes("Transaction failed due to a write conflict or a deadlock")
  );
}

/**
 * Executes an operation with bounded exponential backoff retry for retryable database errors.
 */
export async function runWithTransactionRetry<T>(
  operation: () => Promise<T>,
  maxRetries = 3,
  baseDelayMs = 50
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (err: any) {
      attempt++;
      if (attempt <= maxRetries && isRetryableDatabaseError(err)) {
        const jitter = Math.floor(Math.random() * 30);
        const delay = baseDelayMs * Math.pow(2, attempt - 1) + jitter;
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      throw err;
    }
  }
}
