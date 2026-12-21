import { hasPermission } from "@/lib/auth/permissions";
import { verifyStaffPin } from "./pin";
import type { Order, OrderItem, Prisma } from "@prisma/client";
import type { z } from "zod";
import { postCash } from "@/lib/accounts/cashbook";
import { postEntry } from "@/lib/accounts/partyLedger";
import { refundForReturnedQty } from "@/lib/billing/totals";
import { nextNumber } from "@/lib/docs/series";
import { movePosStock } from "@/lib/inventory/ledger";
import { generateOrderNumber } from "@/lib/orderNumber";
import type { posReturnSchema } from "@/lib/schemas/pos";
import { audit, lockOpenShift, moneySum, PosError, type PosActor, type Tx, posTransaction, requireDrawerCash, requirePermission, storeConfig } from "./operations";
import { lockProducts } from "./saleInventory";
import { tenderAccount } from "./saleService";

type ReturnInput = z.infer<typeof posReturnSchema>;
type Original = Order & { items: OrderItem[] };

async function originalSale(tx: Tx, storeId: string, query: { orderId?: string; invoiceNumber?: string }) {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Order"
    WHERE "storeId" = ${storeId} AND "channel" = 'POS' AND "type" = 'SALE'
      AND (id = ${query.orderId ?? null} OR "invoiceNumber" = ${query.invoiceNumber ?? null})
    FOR UPDATE
  `;
  if (!locked) throw new PosError(404, "POS sale not found");
  const order = await tx.order.findUniqueOrThrow({ where: { id: locked.id }, include: { items: true } });
  if (order.status !== "DELIVERED") throw new PosError(409, "Sale has already been voided or is unavailable");
  return order;
}

function refundableNet(item: OrderItem) {
  return item.netAtSale ?? item.subtotal - item.discount - item.billDiscount;
}

async function claimReturnLines(tx: Tx, order: Original, lines: ReturnInput["lines"]) {
  const seen = new Set<string>();
  const items: Prisma.OrderItemUncheckedCreateWithoutOrderInput[] = [];
  const changes: { productId: string; batchId: string | null; qtyMilli: number; damaged: boolean }[] = [];
  for (const { orderItemId, qtyMilli, damaged } of lines) {
    const sold = order.items.find(item => item.id === orderItemId);
    if (!sold || seen.has(orderItemId)) throw new PosError(400, "Choose distinct lines from the original invoice");
    seen.add(orderItemId);
    const product = sold.qtyStepMilli == null && sold.productId ? await tx.product.findUnique({
      where: { id: sold.productId }, select: { isLoose: true, qtyStepMilli: true },
    }) : null;
    const step = sold.qtyStepMilli ?? (product?.isLoose ? product.qtyStepMilli : 1000);
    const remaining = sold.qtyMilli - sold.returnedQtyMilli;
    if (qtyMilli < remaining && qtyMilli % Math.min(step, sold.qtyMilli) !== 0) {
      throw new PosError(400, "Return quantity does not match the sold line's quantity step");
    }
    const claimed = await tx.orderItem.updateMany({
      where: { id: sold.id, returnedQtyMilli: { equals: sold.returnedQtyMilli, lte: sold.qtyMilli - qtyMilli } },
      data: { returnedQtyMilli: { increment: qtyMilli } },
    });
    if (!claimed.count) throw new PosError(409, "Return quantity exceeds remaining sold quantity");
    const subtotal = refundForReturnedQty({ qtyMilli: sold.qtyMilli, net: refundableNet(sold), returnedQtyMilli: sold.returnedQtyMilli }, qtyMilli);
    const { id: originalLineId, productId, batchId, name, emoji, unit, uom, mrp, price, costAtSale, barcodeId, qtyStepMilli } = sold;
    items.push({
      originalLineId, productId, batchId, name, emoji, unit, uom, mrp, price, costAtSale, barcodeId, qtyStepMilli,
      qtyMilli, quantity: Math.ceil(qtyMilli / 1000), subtotal, netAtSale: subtotal,
    });
    if (productId) changes.push({ productId, batchId, qtyMilli, damaged });
  }
  return { items, changes };
}

export function returnSale(actor: PosActor, input: ReturnInput) {
  requirePermission(actor, "pos.return");
  return posTransaction(async tx => {
    const shift = await lockOpenShift(tx, actor, input.shiftId, input.terminalId);
    const original = await originalSale(tx, shift.storeId, input);
    const config = await storeConfig(tx, shift.storeId);
    if (Date.now() - original.createdAt.getTime() > (config?.posReturnWindowDays ?? 7) * 86400000) {
      throw new PosError(409, "Return window has expired");
    }
    if (input.refundMethod === "CREDIT" && !original.partyId) throw new PosError(400, "Khata refunds require a party on the original sale");
    const { items, changes } = await claimReturnLines(tx, original, input.lines);
    const total = moneySum(items.map(item => item.subtotal));
    if (input.refundMethod === "CASH") requireDrawerCash(shift, total);
    await lockProducts(tx, [...new Set(changes.map(item => item.productId))]);
    const orderNumber = await generateOrderNumber(tx, "POS");
    const invoiceNumber = await nextNumber(tx, "RETURN", { storeId: shift.storeId });
    const order = await tx.order.create({
      data: {
        originalOrderId: original.id, orderNumber, invoiceNumber, partyId: original.partyId, cashierId: actor.id,
        storeId: shift.storeId, shiftId: shift.id, terminalId: shift.terminalId,
        channel: "POS", type: "SALE_RETURN", status: "DELIVERED", paymentStatus: "REFUNDED",
        paymentMethod: input.refundMethod, customerName: original.customerName, customerPhone: original.customerPhone,
        addressLine: original.addressLine, subtotal: total, total, deliveryFee: 0, deliveredAt: new Date(),
        notes: input.reason, items: { create: items },
        statusHistory: { create: { status: "DELIVERED", actorId: actor.id, note: "POS return" } },
      },
      include: { items: true },
    });
    for (const { productId, batchId, qtyMilli, damaged } of changes) {
      const movement = { productId, batchId, referenceId: order.id, actorId: actor.id };
      await movePosStock(tx, { ...movement, deltaMilli: qtyMilli, type: "SALE_RETURN" });
      if (damaged) await movePosStock(tx, { ...movement, deltaMilli: -qtyMilli, type: "DAMAGE_SHRINKAGE" });
    }
    const payment = await tx.payment.create({ data: {
      orderId: order.id, method: input.refundMethod, amount: total, status: "REFUNDED", recordedById: actor.id,
    } });
    const account = tenderAccount(input.refundMethod);
    const ref = { type: "Order", id: order.id };
    if (total && account) {
      await postCash(tx, { account, type: "SALE_REFUND", amount: total, direction: "OUT", shiftId: shift.id,
        storeId: shift.storeId, terminalId: shift.terminalId, actorId: actor.id, ref });
    } else if (total && original.partyId) {
      await postEntry(tx, { partyId: original.partyId, type: "SALE_RETURN", credit: total, actorId: actor.id, ref });
    }
    return { ...order, payments: [payment] };
  });
}

export async function voidSale(actor: PosActor, orderId: string, reason: string, approval?: { approverId: string; pin: string }) {
  let approvedById: string | undefined;
  if (!hasPermission(actor, "pos.void")) {
    if (!approval) requirePermission(actor, "pos.void");
    else approvedById = (await verifyStaffPin(approval.approverId, approval.pin, { managerOnly: true, actorId: actor.id })).user.id;
  }
  return posTransaction(async tx => {
    const sale = await tx.order.findFirst({
      where: { id: orderId, channel: "POS", type: "SALE" },
      select: { shiftId: true, storeId: true },
    });
    if (!sale) throw new PosError(404, "POS sale not found");
    if (!sale.shiftId) throw new PosError(409, "Sale does not belong to an open shift");
    const shift = await lockOpenShift(tx, actor, sale.shiftId, undefined, true);
    const original = await originalSale(tx, shift.storeId, { orderId });
    if (original.items.some(item => item.returnedQtyMilli)) {
      throw new PosError(409, "A sale with returns cannot be voided");
    }
    const [cashEntries, partyEntries, payments] = await Promise.all([
      tx.cashbookEntry.findMany({ where: { refType: "Order", refId: orderId, shiftId: shift.id, type: "SALE" } }),
      tx.partyLedgerEntry.findMany({ where: { refType: "Order", refId: orderId, type: "SALE" } }),
      tx.payment.findMany({ where: { orderId, status: "COLLECTED" } }),
    ]);
    requireDrawerCash(shift, moneySum(cashEntries.filter(e => e.account === "CASH_DRAWER").map(e => e.amount)));
    const productIds = original.items.flatMap(item => item.productId ? [item.productId] : []);
    await lockProducts(tx, productIds);
    for (const item of original.items) {
      if (!item.productId) continue;
      await movePosStock(tx, { productId: item.productId, batchId: item.batchId, deltaMilli: item.qtyMilli,
        type: "CANCEL_RESTORE", referenceId: orderId, actorId: actor.id });
    }
    for (const entry of cashEntries) {
      await postCash(tx, {
        account: entry.account, amount: entry.amount, direction: "OUT", type: "SALE_REFUND",
        shiftId: shift.id, storeId: shift.storeId, terminalId: shift.terminalId,
        ref: { type: "OrderVoid", id: orderId }, reversalOfId: entry.id, note: reason, actorId: actor.id,
      });
    }
    for (const entry of partyEntries) {
      await postEntry(tx, { partyId: entry.partyId, type: "SALE_RETURN", credit: entry.debit, note: reason,
        ref: { type: "OrderVoid", id: orderId }, actorId: actor.id });
    }
    await tx.payment.updateMany({
      where: { orderId, status: "COLLECTED" },
      data: { status: "REFUNDED" },
    });
    for (const payment of payments) {
      await tx.payment.create({ data: { orderId, method: payment.method, amount: -payment.amount,
        status: "REFUNDED", reversalOfId: payment.id, notes: reason, recordedById: actor.id } });
    }
    const order = await tx.order.update({
      where: { id: orderId },
      data: {
        status: "CANCELLED", paymentStatus: "REFUNDED", dueAmount: 0,
        statusHistory: { create: { status: "CANCELLED", note: reason, actorId: actor.id } },
      },
      select: { id: true, invoiceNumber: true, status: true, paymentStatus: true },
    });
    await audit(tx, actor, "pos.void", "Order", orderId, { reason, status: order.status, ...(approvedById && { approvedById }) }, { status: original.status });
    return order;
  });
}
