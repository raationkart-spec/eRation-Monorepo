import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { computeLine } from "@/lib/billing/totals";
import { computeCouponDiscount } from "@/lib/coupon";
import { restoreInventoryAtomic } from "@/lib/inventory/concurrency";
import { canTransitionOrder } from "@/lib/orders/stateMachine";
import { FulfilmentError } from "./errors";

const EDITABLE = ["PLACED", "CONFIRMED"] as const;

/** Resolves a scanned code (ProductBarcode, then legacy barcode / item code) to a product + pack multiplier. */
export async function resolveScan(tx: Prisma.TransactionClient, rawCode: string) {
  const code = rawCode.trim();
  if (!code) throw new FulfilmentError("Scan a barcode", 400, "EMPTY_SCAN");
  const barcode = await tx.productBarcode.findUnique({ where: { code } });
  if (barcode) return { productId: barcode.productId, multiplierMilli: barcode.unitMultiplierMilli };
  const product = await tx.product.findFirst({ where: { OR: [{ barcode: code }, { itemCode: code }] }, select: { id: true } });
  if (product) return { productId: product.id, multiplierMilli: 1000 };
  throw new FulfilmentError(`Unknown barcode ${code}: not in the catalog`, 422, "UNKNOWN_BARCODE");
}

export async function getPickList(orderId: string) {
  const order = await db.order.findUnique({
    where: { id: orderId },
    include: {
      items: { include: { product: { select: { rackLocation: true, isLoose: true, qtyStepMilli: true, itemCode: true } } } },
      delivery: { include: { rider: { select: { id: true, name: true, email: true } } } },
    },
  });
  if (!order) throw new FulfilmentError("Order not found", 404);
  const items = order.items
    .map((i) => ({
      id: i.id, productId: i.productId, name: i.name, unit: i.unit, emoji: i.emoji,
      qtyMilli: i.qtyMilli, pickedQtyMilli: i.pickedQtyMilli, price: i.price, subtotal: i.subtotal,
      rackLocation: i.product?.rackLocation ?? null, isLoose: i.product?.isLoose ?? false,
      itemCode: i.product?.itemCode ?? null,
    }))
    .sort((a, b) => (a.rackLocation ?? "￿").localeCompare(b.rackLocation ?? "￿", "en", { numeric: true }) || a.name.localeCompare(b.name));
  return {
    order: {
      id: order.id, orderNumber: order.orderNumber, status: order.status, customerName: order.customerName,
      customerPhone: order.customerPhone, addressLine: order.addressLine, notes: order.notes, total: order.total,
      subtotal: order.subtotal, deliveryFee: order.deliveryFee, discount: order.discount, createdAt: order.createdAt,
    },
    delivery: order.delivery,
    items,
  };
}

/** Recomputes subtotal, coupon, tokens and total after lines changed. Keeps delivery/platform fee and token discount. */
async function recomputeTotals(tx: Prisma.TransactionClient, orderId: string) {
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
  const subtotal = order.items.reduce((s, i) => s + i.subtotal, 0);
  let discount = 0;
  let couponCode = order.couponCode;
  if (couponCode) {
    const coupon = await tx.coupon.findUnique({ where: { code: couponCode } });
    const result = coupon ? computeCouponDiscount({ ...coupon, usedCount: Math.max(0, coupon.usedCount - 1) }, subtotal) : null;
    if (result && "discount" in result) discount = result.discount;
    else {
      couponCode = null;
      if (coupon) await tx.coupon.updateMany({ where: { id: coupon.id, usedCount: { gt: 0 } }, data: { usedCount: { decrement: 1 } } });
    }
  }
  const tokenDiscount = Math.min(order.tokenDiscount, Math.max(0, subtotal - discount));
  const total = Math.max(0, subtotal + order.deliveryFee + order.platformFee - discount - tokenDiscount);
  const tokensEarned = Math.floor(subtotal / 1000);
  if (order.userId && tokensEarned !== order.tokensEarned) {
    const user = await tx.user.findUnique({ where: { id: order.userId }, select: { tokenBalance: true } });
    const next = Math.max(0, (user?.tokenBalance ?? 0) + (tokensEarned - order.tokensEarned));
    await tx.user.update({ where: { id: order.userId }, data: { tokenBalance: next } });
  }
  return tx.order.update({
    where: { id: orderId },
    data: { subtotal, discount, couponCode, tokenDiscount, total, tokensEarned },
    include: { items: true },
  });
}

async function loadEditableOrder(tx: Prisma.TransactionClient, orderId: string) {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
  if (!locked) throw new FulfilmentError("Order not found", 404);
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
  if (!(EDITABLE as readonly string[]).includes(order.status)) {
    throw new FulfilmentError(`Order is ${order.status}; picking is closed`, 409, "NOT_PICKABLE");
  }
  return order;
}

const note = (tx: Prisma.TransactionClient, order: { id: string; status: never | string }, text: string, actorId: string, notesAppend = false) =>
  Promise.all([
    tx.orderStatusHistory.create({ data: { orderId: order.id, status: order.status as never, note: text, actorId } }),
    notesAppend
      ? tx.$executeRaw`UPDATE "Order" SET "notes" = COALESCE("notes" || E'\n', '') || ${text} WHERE "id" = ${order.id}`
      : Promise.resolve(),
  ]);

/** Lowers a line to newQtyMilli (0 removes it): restores stock via the ledger and recomputes the order. */
async function shrinkLine(
  tx: Prisma.TransactionClient,
  order: { id: string; status: string; orderNumber: string; items: { id: string; productId: string | null; qtyMilli: number; price: number; pickedQtyMilli: number }[] },
  itemId: string,
  newQtyMilli: number,
  actorId: string,
  reason: string,
) {
  const item = order.items.find((i) => i.id === itemId);
  if (!item) throw new FulfilmentError("Line not found on this order", 404);
  if (!Number.isInteger(newQtyMilli) || newQtyMilli < 0) throw new FulfilmentError("Quantity must be zero or positive", 400);
  if (newQtyMilli >= item.qtyMilli) throw new FulfilmentError("New quantity must be lower than the ordered quantity", 422, "NOT_A_REDUCTION");
  if (newQtyMilli === 0 && order.items.length === 1) {
    throw new FulfilmentError("This is the only line; cancel the order instead", 422, "LAST_LINE");
  }
  const diff = item.qtyMilli - newQtyMilli;
  if (item.productId) {
    await restoreInventoryAtomic(tx, [{ productId: item.productId, qtyMilli: diff }], {
      referenceId: order.id, reason: `${reason} (order ${order.orderNumber})`, actorId,
    });
  }
  if (newQtyMilli === 0) {
    await tx.orderItem.delete({ where: { id: item.id } });
  } else {
    const gross = computeLine({ unitPrice: item.price, qtyMilli: newQtyMilli }).gross;
    await tx.orderItem.update({
      where: { id: item.id },
      data: {
        qtyMilli: newQtyMilli, quantity: Math.ceil(newQtyMilli / 1000), subtotal: gross,
        pickedQtyMilli: Math.min(item.pickedQtyMilli, newQtyMilli),
      },
    });
  }
}

export interface ScanResult {
  itemId: string;
  name: string;
  qtyMilli: number;
  pickedQtyMilli: number;
  done: boolean;
}

/**
 * Packer scans a barcode. A product that is not on the order is rejected loudly (422 WRONG_ITEM).
 * Loose items require `weightMilli`; if it is lower than ordered the line and totals are reduced.
 */
export async function scanPick(orderId: string, code: string, actorId: string, weightMilli?: number): Promise<ScanResult & { orderTotal: number }> {
  return db.$transaction(async (tx) => {
    const order = await loadEditableOrder(tx, orderId);
    const { productId, multiplierMilli } = await resolveScan(tx, code);
    const lines = order.items.filter((i) => i.productId === productId);
    if (!lines.length) {
      const product = await tx.product.findUnique({ where: { id: productId }, select: { name: true } });
      throw new FulfilmentError(`WRONG ITEM: ${product?.name ?? "this item"} is not on order ${order.orderNumber}`, 422, "WRONG_ITEM");
    }
    const line = lines.find((l) => l.pickedQtyMilli < l.qtyMilli);
    if (!line) throw new FulfilmentError(`${lines[0].name} is already fully picked`, 409, "ALREADY_PICKED");
    const product = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { isLoose: true } });

    let orderTotal = order.total;
    if (product.isLoose) {
      if (!Number.isInteger(weightMilli) || (weightMilli as number) <= 0) {
        throw new FulfilmentError(`Enter the weighed quantity for ${line.name}`, 422, "WEIGHT_REQUIRED");
      }
      const weight = weightMilli as number;
      if (weight > line.qtyMilli) throw new FulfilmentError(`Weighed quantity exceeds the ordered ${line.qtyMilli / 1000}`, 422, "OVER_QTY");
      if (weight < line.qtyMilli) {
        await shrinkLine(tx, order, line.id, weight, actorId, "Loose weight lower than ordered");
        orderTotal = (await recomputeTotals(tx, order.id)).total;
        await note(tx, order, `${line.name}: weighed ${weight / 1000} of ${line.qtyMilli / 1000}; total updated`, actorId, true);
      }
      await tx.orderItem.update({ where: { id: line.id }, data: { pickedQtyMilli: weight } });
      return { itemId: line.id, name: line.name, qtyMilli: weight, pickedQtyMilli: weight, done: true, orderTotal };
    }

    const increment = Math.max(1000, multiplierMilli);
    if (line.pickedQtyMilli + increment > line.qtyMilli) {
      throw new FulfilmentError(`${line.name}: scan would exceed the ordered quantity`, 422, "OVER_QTY");
    }
    const picked = line.pickedQtyMilli + increment;
    await tx.orderItem.update({ where: { id: line.id }, data: { pickedQtyMilli: picked } });
    return { itemId: line.id, name: line.name, qtyMilli: line.qtyMilli, pickedQtyMilli: picked, done: picked >= line.qtyMilli, orderTotal };
  });
}

/** Out of stock / unavailable: reduce the line to what is available (0 removes it); stock restored, totals recomputed. */
export async function markUnavailable(orderId: string, itemId: string, availableQtyMilli: number, actorId: string, text?: string) {
  return db.$transaction(async (tx) => {
    const order = await loadEditableOrder(tx, orderId);
    const item = order.items.find((i) => i.id === itemId);
    if (!item) throw new FulfilmentError("Line not found on this order", 404);
    const before = item.qtyMilli;
    await shrinkLine(tx, order, itemId, availableQtyMilli, actorId, "Out of stock during picking");
    const updated = await recomputeTotals(tx, order.id);
    const what = availableQtyMilli === 0 ? "removed" : `reduced ${before / 1000} → ${availableQtyMilli / 1000}`;
    await note(
      tx, order,
      `CALL CUSTOMER: ${item.name} ${what} (out of stock / substitute). New total ${(updated.total / 100).toFixed(2)}.${text ? ` ${text}` : ""}`,
      actorId, true,
    );
    return { order: updated, callCustomer: true, customerPhone: order.customerPhone };
  });
}

/** Moves a fully picked CONFIRMED order to PACKED. */
export async function packOrder(orderId: string, actorId: string) {
  return db.$transaction(async (tx) => {
    const order = await loadEditableOrder(tx, orderId);
    if (order.status !== "CONFIRMED" || !canTransitionOrder(order.status, "PACKED")) {
      throw new FulfilmentError("Confirm the order before packing it", 409, "NOT_CONFIRMED");
    }
    const open = order.items.filter((i) => i.pickedQtyMilli < i.qtyMilli);
    if (open.length) {
      throw new FulfilmentError(`Pick all items first: ${open.map((i) => i.name).join(", ")}`, 422, "INCOMPLETE");
    }
    const { count } = await tx.order.updateMany({ where: { id: orderId, status: "CONFIRMED" }, data: { status: "PACKED" } });
    if (!count) throw new FulfilmentError("Order status changed concurrently", 409);
    await tx.orderStatusHistory.create({ data: { orderId, status: "PACKED", actorId, note: "All items scanned and packed" } });
    return tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
  });
}
