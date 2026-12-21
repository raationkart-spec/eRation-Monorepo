import type { CashbookAccount, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { postEntry } from "@/lib/accounts/partyLedger";
import { postCash } from "@/lib/accounts/cashbook";
import { nextNumber } from "@/lib/docs/series";
import { recordStockMovements, type StockMovementEntry } from "@/lib/inventory/ledger";
import { syncPurchaseOrderReceipt } from "./poReceipt";
import { divRound, lineAmounts, netUnitRate, weightedAvgCost } from "./cost";

export class PurchaseError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface PurchaseLineInput {
  productId: string;
  qtyMilli: number;
  freeQtyMilli?: number;
  rate: number;
  discountBp?: number;
  mrp?: number | null;
  batchNo?: string | null;
  mfgDate?: string | null;
  expiryDate?: string | null;
}

export interface PurchaseInput {
  supplierId: string;
  billNo: string;
  billDate: string; // YYYY-MM-DD
  items: PurchaseLineInput[];
  discount?: number;
  otherCharges?: number;
  roundOff?: number;
  payNow?: number;
  payAccount?: CashbookAccount | null;
  billPhotoUrl?: string | null;
  note?: string | null;
}

const date = (v?: string | null) => (v ? new Date(`${v}T00:00:00Z`) : null);

function computeTotals(input: PurchaseInput) {
  const lines = input.items.map((item) => ({
    ...item,
    freeQtyMilli: item.freeQtyMilli ?? 0,
    discountBp: item.discountBp ?? 0,
    lineTotal: lineAmounts({ qtyMilli: item.qtyMilli, rate: item.rate, discountBp: item.discountBp ?? 0 }).lineTotal,
  }));
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  const total = subtotal - (input.discount ?? 0) + (input.otherCharges ?? 0) + (input.roundOff ?? 0);
  if (total < 0) throw new PurchaseError("Purchase total cannot be negative");
  if (total > 2_147_483_647) throw new PurchaseError("Purchase total is too large");
  return { lines, subtotal, total };
}

function itemRows(lines: ReturnType<typeof computeTotals>["lines"]) {
  return lines.map((l) => ({
    productId: l.productId, qtyMilli: l.qtyMilli, freeQtyMilli: l.freeQtyMilli, rate: l.rate, mrp: l.mrp ?? null,
    batchNo: l.batchNo?.trim() || null, mfgDate: date(l.mfgDate), expiryDate: date(l.expiryDate),
    discountBp: l.discountBp, lineTotal: l.lineTotal,
  }));
}

async function assertSupplier(tx: Prisma.TransactionClient, supplierId: string) {
  const supplier = await tx.party.findUnique({ where: { id: supplierId }, select: { type: true } });
  if (!supplier) throw new PurchaseError("Supplier not found", 404);
  if (supplier.type === "CUSTOMER") throw new PurchaseError("Selected party is not a supplier");
}

function paymentFields(input: PurchaseInput, total: number) {
  const payNow = input.payNow ?? 0;
  if (payNow < 0 || payNow > total) throw new PurchaseError("Payment cannot exceed the bill total");
  return { payNow, payAccount: payNow > 0 ? input.payAccount ?? "CASH_DRAWER" : null };
}

export async function createDraft(input: PurchaseInput) {
  const { lines, subtotal, total } = computeTotals(input);
  return db.$transaction(async (tx) => {
    await assertSupplier(tx, input.supplierId);
    return tx.purchase.create({
      data: {
        supplierId: input.supplierId, billNo: input.billNo.trim(), billDate: date(input.billDate)!,
        subtotal, discount: input.discount ?? 0, otherCharges: input.otherCharges ?? 0, roundOff: input.roundOff ?? 0,
        total, ...paymentFields(input, total), billPhotoUrl: input.billPhotoUrl ?? null, note: input.note ?? null,
        items: { create: itemRows(lines) },
      },
      include: { items: true },
    });
  });
}

export async function updateDraft(id: string, input: PurchaseInput) {
  const { lines, subtotal, total } = computeTotals(input);
  return db.$transaction(async (tx) => {
    const existing = await tx.purchase.findUnique({ where: { id }, select: { status: true } });
    if (!existing) throw new PurchaseError("Purchase not found", 404);
    if (existing.status !== "DRAFT") throw new PurchaseError("Only drafts can be edited", 409);
    await assertSupplier(tx, input.supplierId);
    await tx.purchaseItem.deleteMany({ where: { purchaseId: id } });
    return tx.purchase.update({
      where: { id },
      data: {
        supplierId: input.supplierId, billNo: input.billNo.trim(), billDate: date(input.billDate)!,
        subtotal, discount: input.discount ?? 0, otherCharges: input.otherCharges ?? 0, roundOff: input.roundOff ?? 0,
        total, ...paymentFields(input, total), billPhotoUrl: input.billPhotoUrl ?? null, note: input.note ?? null,
        items: { create: itemRows(lines) },
      },
      include: { items: true },
    });
  });
}

interface LockedProduct {
  id: string;
  name: string;
  stockMilli: number;
  avgCost: number | null;
  costPrice: number | null;
  trackBatch: boolean;
  storeId: string;
}

async function lockProduct(tx: Prisma.TransactionClient, productId: string) {
  const [product] = await tx.$queryRaw<LockedProduct[]>`
    SELECT "id", "name", "stockMilli", "avgCost", "costPrice", "trackBatch", "storeId"
    FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
  if (!product) throw new PurchaseError("A product on this bill no longer exists", 409);
  return product;
}

export interface PostOptions {
  actorId?: string | null;
  payNow?: number;
  payAccount?: CashbookAccount;
  expectedTotal?: number;
}

/**
 * Posts a draft purchase: stock-in movements, batches, weighted avgCost, costPrice, supplier ledger,
 * optional payment and cash book. Idempotent: posting a posted purchase returns it unchanged.
 */
export async function postPurchase(id: string, options: PostOptions = {}) {
  return db.$transaction(async (tx) => {
    const claimed = await tx.$queryRaw<{ id: string }[]>`
      UPDATE "Purchase" SET "status" = 'POSTED', "postedAt" = now()
      WHERE "id" = ${id} AND "status" = 'DRAFT' RETURNING "id"`;
    const purchase = await tx.purchase.findUnique({ where: { id }, include: { items: true } });
    if (!purchase) throw new PurchaseError("Purchase not found", 404);
    if (!claimed.length) {
      if (purchase.status === "POSTED") return { purchase, alreadyPosted: true };
      throw new PurchaseError("Cancelled purchases cannot be posted", 409);
    }
    if (!purchase.items.length) throw new PurchaseError("Add at least one item before posting");
    if (options.expectedTotal !== undefined && options.expectedTotal !== purchase.total) {
      throw new PurchaseError(`Bill total mismatch: entered ${purchase.total}, supplier bill ${options.expectedTotal} (paise)`, 422);
    }
    const payNow = options.payNow ?? purchase.payNow;
    if (payNow < 0 || payNow > purchase.total) throw new PurchaseError("Payment cannot exceed the bill total");
    const payAccount = options.payAccount ?? purchase.payAccount ?? "CASH_DRAWER";

    const docNumber = await nextNumber(tx, "PURCHASE");
    const movements: StockMovementEntry[] = [];
    const items = [...purchase.items].sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0));

    for (const item of items) {
      const product = await lockProduct(tx, item.productId);
      const inQty = item.qtyMilli + item.freeQtyMilli;
      const oldAvg = product.avgCost ?? product.costPrice;
      const avgCost = weightedAvgCost({
        oldQtyMilli: product.stockMilli, oldAvg, qtyMilli: item.qtyMilli, freeQtyMilli: item.freeQtyMilli, lineTotal: item.lineTotal,
      });
      const latestRate = netUnitRate(item.lineTotal, item.qtyMilli);
      const unitCost = latestRate ?? 0;
      if (product.stockMilli + inQty > 2_147_483_647) throw new PurchaseError(`Stock for "${product.name}" would overflow`);

      let batchId: string | null = null;
      if (product.trackBatch) {
        const batchNo = item.batchNo ?? docNumber;
        const batch = await tx.batch.findFirst({ where: { productId: product.id, batchNo, expiryDate: item.expiryDate } });
        const mrp = item.mrp ?? 0;
        batchId = batch
          ? (await tx.batch.update({
              where: { id: batch.id },
              data: { qtyMilli: { increment: inQty }, costPrice: unitCost, ...(item.mrp ? { mrp } : {}) },
            })).id
          : (await tx.batch.create({
              data: { productId: product.id, batchNo, mfgDate: item.mfgDate, expiryDate: item.expiryDate, mrp, costPrice: unitCost, qtyMilli: inQty },
            })).id;
        await tx.purchaseItem.update({ where: { id: item.id }, data: { batchId } });
      }

      await tx.product.update({
        where: { id: product.id },
        data: {
          stockMilli: { increment: inQty },
          avgCost: avgCost ?? undefined,
          ...(latestRate !== null && { costPrice: latestRate }),
        },
      });
      movements.push({
        productId: product.id, deltaMilli: inQty, beforeMilli: product.stockMilli, afterMilli: product.stockMilli + inQty,
        storeId: product.storeId, type: "RESTOCK_PURCHASE", referenceId: id, batchId,
        reason: `Purchase ${docNumber} (${purchase.billNo})`, actorId: options.actorId,
      });
    }
    await recordStockMovements(tx, movements);

    if (purchase.total > 0) {
      await postEntry(tx, {
        partyId: purchase.supplierId, type: "PURCHASE", credit: purchase.total, ref: { type: "PURCHASE", id },
        note: `Purchase ${docNumber} / bill ${purchase.billNo}`, actorId: options.actorId, allowOverLimit: true,
      });
    }
    if (payNow > 0) {
      await postEntry(tx, {
        partyId: purchase.supplierId, type: "PAYMENT_OUT", debit: payNow, ref: { type: "PURCHASE_PAYMENT", id },
        note: `Paid with ${docNumber}`, actorId: options.actorId, allowOverLimit: true,
      });
      await postCash(tx, {
        account: payAccount, direction: "OUT", type: "PURCHASE_PAYMENT", amount: payNow,
        note: `Purchase ${docNumber}`, ref: { type: "PURCHASE", id }, actorId: options.actorId,
      });
    }
    const posted = await tx.purchase.update({
      where: { id }, data: { docNumber, paid: payNow, payNow, payAccount: payNow > 0 ? payAccount : null }, include: { items: true },
    });
    if (purchase.purchaseOrderId) await syncPurchaseOrderReceipt(tx, purchase.purchaseOrderId);
    return { purchase: posted, alreadyPosted: false };
  }, { maxWait: 15_000, timeout: 30_000 });
}

/** Removes stock only if still available; throws 409 otherwise. */
async function removeStock(
  tx: Prisma.TransactionClient,
  item: { productId: string; batchId: string | null; qtyMilli: number },
  type: "PURCHASE_RETURN",
  referenceId: string,
  reason: string,
  actorId: string | null | undefined,
  movements: StockMovementEntry[],
) {
  const product = await lockProduct(tx, item.productId);
  if (product.stockMilli < item.qtyMilli) {
    throw new PurchaseError(`Not enough stock of "${product.name}" left to reverse (${product.stockMilli} < ${item.qtyMilli} milli-units)`, 409);
  }
  if (item.batchId) {
    const done = await tx.batch.updateMany({
      where: { id: item.batchId, qtyMilli: { gte: item.qtyMilli } }, data: { qtyMilli: { decrement: item.qtyMilli } },
    });
    if (!done.count) throw new PurchaseError(`Batch stock of "${product.name}" is already used`, 409);
  }
  await tx.product.update({ where: { id: product.id }, data: { stockMilli: { decrement: item.qtyMilli } } });
  movements.push({
    productId: product.id, deltaMilli: -item.qtyMilli, beforeMilli: product.stockMilli,
    afterMilli: product.stockMilli - item.qtyMilli, storeId: product.storeId, type, referenceId, batchId: item.batchId,
    reason, actorId,
  });
}

/** Cancels a posted purchase with reversal entries, only if every received unit is still in stock. */
export async function cancelPurchase(id: string, actorId?: string | null) {
  return db.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Purchase" WHERE "id" = ${id} FOR UPDATE`;
    if (!locked) throw new PurchaseError("Purchase not found", 404);
    const purchase = await tx.purchase.findUniqueOrThrow({ where: { id }, include: { items: true, returns: true } });
    if (purchase.status === "CANCELLED") return { purchase, alreadyCancelled: true };
    if (purchase.status !== "POSTED") {
      throw new PurchaseError("Only posted purchases can be cancelled", 409);
    }
    if (purchase.returns.some((r) => r.status === "POSTED")) {
      throw new PurchaseError("This purchase has returns; cancel is not possible", 409);
    }
    await tx.purchase.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    const movements: StockMovementEntry[] = [];
    const reason = `Purchase ${purchase.docNumber} cancelled`;
    const items = [...purchase.items].sort((a, b) => (a.productId < b.productId ? -1 : 1));
    for (const item of items) {
      await removeStock(tx, { ...item, qtyMilli: item.qtyMilli + item.freeQtyMilli }, "PURCHASE_RETURN", id, reason, actorId, movements);
    }
    await recordStockMovements(tx, movements);

    if (purchase.total > 0) {
      await postEntry(tx, {
        partyId: purchase.supplierId, type: "PURCHASE_RETURN", debit: purchase.total, ref: { type: "PURCHASE_CANCEL", id },
        note: reason, actorId, allowOverLimit: true,
      });
    }
    if (purchase.paid > 0) {
      await postEntry(tx, {
        partyId: purchase.supplierId, type: "ADJUSTMENT", credit: purchase.paid, ref: { type: "PURCHASE_CANCEL", id },
        note: `${reason}: payment refunded`, actorId, allowOverLimit: true,
      });
      await postCash(tx, {
        account: purchase.payAccount ?? "CASH_DRAWER", direction: "IN", type: "ADJUSTMENT", amount: purchase.paid,
        note: `${reason}: payment refunded`, ref: { type: "PURCHASE_CANCEL", id }, actorId,
      });
    }
    if (purchase.purchaseOrderId) await syncPurchaseOrderReceipt(tx, purchase.purchaseOrderId);
    return { purchase: await tx.purchase.findUniqueOrThrow({ where: { id }, include: { items: true } }), alreadyCancelled: false };
  }, { maxWait: 15_000, timeout: 30_000 });
}

export interface PurchaseReturnInput {
  purchaseId: string;
  items: { purchaseItemId: string; qtyMilli: number; freeQtyMilli?: number; rate?: number }[];
  refund?: number;
  refundAccount?: CashbookAccount;
  note?: string | null;
}

/** Debit note: stock out, supplier ledger debit, optional refund received. */
export async function postPurchaseReturn(input: PurchaseReturnInput, actorId?: string | null) {
  return db.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Purchase" WHERE "id" = ${input.purchaseId} FOR UPDATE`;
    if (!locked) throw new PurchaseError("Purchase not found", 404);
    const purchase = await tx.purchase.findUniqueOrThrow({ where: { id: input.purchaseId }, include: { items: true } });
    if (purchase.status !== "POSTED") throw new PurchaseError("Only posted purchases can be returned", 409);

    const prior = await tx.purchaseReturnItem.groupBy({
      by: ["purchaseItemId"], where: { purchaseReturn: { purchaseId: purchase.id, status: "POSTED" } },
      _sum: { qtyMilli: true, freeQtyMilli: true },
    });
    const claimedMap = new Map(
      prior.map((p) => [p.purchaseItemId, { qtyMilli: p._sum.qtyMilli ?? 0, freeQtyMilli: p._sum.freeQtyMilli ?? 0 }]),
    );
    const byId = new Map(purchase.items.map((i) => [i.id, i]));

    let total = 0;
    const rows: { purchaseItemId: string; qtyMilli: number; freeQtyMilli: number; rate: number }[] = [];
    const stockOut: { productId: string; batchId: string | null; qtyMilli: number }[] = [];
    for (const line of input.items) {
      const item = byId.get(line.purchaseItemId);
      if (!item) throw new PurchaseError("Return line does not belong to this purchase");
      const free = line.freeQtyMilli ?? 0;
      const done = claimedMap.get(item.id) ?? { qtyMilli: 0, freeQtyMilli: 0 };
      const nextQty = done.qtyMilli + line.qtyMilli;
      const nextFree = done.freeQtyMilli + free;
      if (nextQty > item.qtyMilli || nextFree > item.freeQtyMilli) {
        throw new PurchaseError("Return quantity exceeds what was purchased");
      }
      claimedMap.set(item.id, { qtyMilli: nextQty, freeQtyMilli: nextFree });
      const rate = line.rate ?? netUnitRate(item.lineTotal, item.qtyMilli) ?? 0;
      total += Number(divRound(BigInt(rate) * BigInt(line.qtyMilli), 1000n));
      rows.push({ purchaseItemId: item.id, qtyMilli: line.qtyMilli, freeQtyMilli: free, rate });
      stockOut.push({ productId: item.productId, batchId: item.batchId, qtyMilli: line.qtyMilli + free });
    }
    const refund = input.refund ?? 0;
    if (refund < 0 || refund > total) throw new PurchaseError("Refund cannot exceed the return value");

    const docNumber = await nextNumber(tx, "PURCHASE");
    const ret = await tx.purchaseReturn.create({
      data: {
        purchaseId: purchase.id, docNumber, total, refund, refundAccount: refund > 0 ? input.refundAccount ?? "CASH_DRAWER" : null,
        status: "POSTED", postedAt: new Date(), note: input.note ?? null, items: { create: rows },
      },
      include: { items: true },
    });

    const movements: StockMovementEntry[] = [];
    stockOut.sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0));
    for (const s of stockOut) {
      await removeStock(tx, s, "PURCHASE_RETURN", ret.id, `Purchase return ${docNumber}`, actorId, movements);
    }
    await recordStockMovements(tx, movements);

    if (total > 0) {
      await postEntry(tx, {
        partyId: purchase.supplierId, type: "PURCHASE_RETURN", debit: total, ref: { type: "PURCHASE_RETURN", id: ret.id },
        note: `Debit note ${docNumber}`, actorId, allowOverLimit: true,
      });
    }
    if (refund > 0) {
      await postEntry(tx, {
        partyId: purchase.supplierId, type: "PAYMENT_IN", credit: refund, ref: { type: "PURCHASE_RETURN", id: ret.id },
        note: `Refund for ${docNumber}`, actorId, allowOverLimit: true,
      });
      await postCash(tx, {
        account: ret.refundAccount!, direction: "IN", type: "SUPPLIER_PAYMENT", category: "purchase-return-refund",
        amount: refund, note: `Refund for ${docNumber}`, ref: { type: "PURCHASE_RETURN", id: ret.id }, actorId,
      });
    }
    return ret;
  }, { maxWait: 15_000, timeout: 30_000 });
}
