import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { nextNumber } from "@/lib/docs/series";
import { createDraft, PurchaseError } from "./service";

export interface PoLineInput {
  productId: string;
  qtyMilli: number;
  rate?: number;
}

export interface PoInput {
  supplierId: string;
  expectedDate?: string | null; // YYYY-MM-DD
  notes?: string | null;
  items: PoLineInput[];
}

const day = (v?: string | null) => (v ? new Date(`${v}T00:00:00Z`) : null);

function mergeLines(items: PoLineInput[]) {
  const map = new Map<string, { productId: string; qtyMilli: number; rate: number }>();
  for (const i of items) {
    if (!Number.isInteger(i.qtyMilli) || i.qtyMilli <= 0) throw new PurchaseError("PO quantity must be positive");
    const rate = i.rate ?? 0;
    if (!Number.isInteger(rate) || rate < 0) throw new PurchaseError("PO rate must be a non-negative integer");
    const existing = map.get(i.productId);
    if (existing) existing.qtyMilli += i.qtyMilli;
    else map.set(i.productId, { productId: i.productId, qtyMilli: i.qtyMilli, rate });
  }
  if (!map.size) throw new PurchaseError("Add at least one item");
  return [...map.values()];
}

async function assertSupplier(tx: Prisma.TransactionClient, supplierId: string) {
  const supplier = await tx.party.findUnique({ where: { id: supplierId }, select: { type: true } });
  if (!supplier) throw new PurchaseError("Supplier not found", 404);
  if (supplier.type === "CUSTOMER") throw new PurchaseError("Selected party is not a supplier");
}

export async function createPurchaseOrder(input: PoInput) {
  const items = mergeLines(input.items);
  return db.$transaction(async (tx) => {
    await assertSupplier(tx, input.supplierId);
    const docNumber = await nextNumber(tx, "PO");
    return tx.purchaseOrder.create({
      data: {
        supplierId: input.supplierId, docNumber, expectedDate: day(input.expectedDate), notes: input.notes ?? null,
        items: { create: items },
      },
      include: { items: true },
    });
  });
}

/** One draft PO per supplier group from the reorder screen. */
export async function createPurchaseOrdersFromGroups(groups: { supplierId: string; items: PoLineInput[] }[]) {
  const created = [];
  for (const g of groups) created.push(await createPurchaseOrder({ supplierId: g.supplierId, items: g.items }));
  return created;
}

export async function updatePurchaseOrder(id: string, input: PoInput) {
  const items = mergeLines(input.items);
  return db.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findUnique({ where: { id }, include: { items: true } });
    if (!po) throw new PurchaseError("Purchase order not found", 404);
    if (po.status !== "DRAFT" && po.status !== "SENT") throw new PurchaseError("Only draft or sent orders can be edited", 409);
    if (po.items.some((i) => i.receivedQtyMilli > 0)) throw new PurchaseError("Already partly received; cannot edit", 409);
    await assertSupplier(tx, input.supplierId);
    await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: id } });
    return tx.purchaseOrder.update({
      where: { id },
      data: {
        supplierId: input.supplierId, expectedDate: day(input.expectedDate), notes: input.notes ?? null,
        items: { create: items },
      },
      include: { items: true },
    });
  });
}

export async function setPurchaseOrderStatus(id: string, status: "SENT" | "CANCELLED") {
  return db.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findUnique({ where: { id }, include: { items: true } });
    if (!po) throw new PurchaseError("Purchase order not found", 404);
    if (po.status === status) return po;
    if (status === "SENT" && po.status !== "DRAFT") throw new PurchaseError("Only a draft can be marked sent", 409);
    if (status === "CANCELLED") {
      if (po.status === "RECEIVED" || po.items.some((i) => i.receivedQtyMilli > 0)) {
        throw new PurchaseError("A received order cannot be cancelled", 409);
      }
      await tx.purchase.updateMany({ where: { purchaseOrderId: id, status: "DRAFT" }, data: { status: "CANCELLED" } });
    }
    return tx.purchaseOrder.update({ where: { id }, data: { status }, include: { items: true } });
  });
}

const istToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/**
 * Converts the outstanding quantities of a PO into a DRAFT purchase. Posting that purchase
 * (existing flow) updates receivedQty and the PO status. Re-uses an open draft if one exists.
 */
export async function receivePurchaseOrder(id: string, opts: { billNo?: string; billDate?: string } = {}) {
  const po = await db.purchaseOrder.findUnique({ where: { id }, include: { items: true } });
  if (!po) throw new PurchaseError("Purchase order not found", 404);
  if (po.status === "CANCELLED") throw new PurchaseError("Cancelled order", 409);
  if (po.status === "RECEIVED") throw new PurchaseError("Order already fully received", 409);

  const open = await db.purchase.findFirst({ where: { purchaseOrderId: id, status: "DRAFT" }, include: { items: true } });
  if (open) return open;

  const lines = po.items
    .map((i) => ({ productId: i.productId, qtyMilli: i.qtyMilli - i.receivedQtyMilli, rate: i.rate }))
    .filter((l) => l.qtyMilli > 0);
  if (!lines.length) throw new PurchaseError("Nothing left to receive", 409);

  const draft = await createDraft({
    supplierId: po.supplierId,
    billNo: opts.billNo?.trim() || po.docNumber,
    billDate: opts.billDate ?? istToday(),
    items: lines,
    note: `Against ${po.docNumber}`,
  });
  await db.purchase.update({ where: { id: draft.id }, data: { purchaseOrderId: id } });
  if (po.status === "DRAFT") await db.purchaseOrder.update({ where: { id }, data: { status: "SENT" } });
  return { ...draft, purchaseOrderId: id };
}

export function poWhatsappMessage(po: {
  docNumber: string; expectedDate: Date | null; notes: string | null;
  items: { qtyMilli: number; product: { name: string; unit: string } }[];
}, storeName: string) {
  const qty = (m: number) => (m / 1000).toLocaleString("en-IN", { maximumFractionDigits: 3 });
  const lines = po.items.map((i, n) => `${n + 1}. ${i.product.name} (${i.product.unit}) x ${qty(i.qtyMilli)}`);
  const text = [
    `Namaste, ${storeName} ka Purchase Order ${po.docNumber}:`, ...lines,
    po.expectedDate ? `Delivery chahiye: ${po.expectedDate.toISOString().slice(0, 10)}` : "",
    po.notes ?? "", "Dhanyavaad!",
  ].filter(Boolean).join("\n");
  return text;
}

export function whatsappUrl(phone: string | null | undefined, text: string) {
  const digits = (phone ?? "").replace(/\D/g, "");
  const full = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}
