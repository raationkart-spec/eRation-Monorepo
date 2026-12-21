import type { CodMethod, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { postCash } from "@/lib/accounts/cashbook";
import { canTransitionOrder } from "@/lib/orders/stateMachine";
import { FulfilmentError } from "./errors";

const RIDER_REF = "RIDER_DEPOSIT";

export async function listRiders() {
  return db.user.findMany({
    where: { role: "RIDER", isActive: true },
    select: { id: true, name: true, email: true, phone: true },
    orderBy: { name: "asc" },
  });
}

/** Assigns (or re-assigns before delivery) a rider; `dispatch` also moves PACKED → OUT_FOR_DELIVERY. */
export async function assignRider(orderId: string, riderId: string, actorId: string, dispatch = false) {
  return db.$transaction(async (tx) => {
    const rider = await tx.user.findUnique({ where: { id: riderId }, select: { role: true, isActive: true, name: true } });
    if (!rider || rider.role !== "RIDER" || !rider.isActive) throw new FulfilmentError("Selected user is not an active rider", 422);
    const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
    if (!locked) throw new FulfilmentError("Order not found", 404);
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { delivery: true } });
    if (order.status !== "PACKED" && order.status !== "OUT_FOR_DELIVERY") {
      throw new FulfilmentError("Orders can be assigned to a rider once packed", 409);
    }
    if (order.delivery?.deliveredAt) throw new FulfilmentError("Already delivered", 409);
    const now = new Date();
    const assignment = await tx.deliveryAssignment.upsert({
      where: { orderId },
      create: { orderId, riderId },
      update: { riderId, assignedAt: now },
    });
    await tx.orderStatusHistory.create({
      data: { orderId, status: order.status, actorId, note: `Assigned to rider ${rider.name ?? riderId}` },
    });
    if (dispatch && order.status === "PACKED") {
      if (!canTransitionOrder("PACKED", "OUT_FOR_DELIVERY")) throw new FulfilmentError("Invalid transition", 409);
      const { count } = await tx.order.updateMany({ where: { id: orderId, status: "PACKED" }, data: { status: "OUT_FOR_DELIVERY" } });
      if (!count) throw new FulfilmentError("Order status changed concurrently", 409);
      await tx.deliveryAssignment.update({ where: { orderId }, data: { pickedUpAt: now } });
      await tx.orderStatusHistory.create({
        data: { orderId, status: "OUT_FOR_DELIVERY", actorId, note: `Out for delivery with ${rider.name ?? "rider"}` },
      });
    }
    return tx.deliveryAssignment.findUniqueOrThrow({ where: { id: assignment.id } });
  });
}

/** Orders for one rider only. Delivered ones from the last 2 days stay visible for the cash tally. */
export async function riderOrders(riderId: string) {
  const since = new Date(Date.now() - 2 * 86_400_000);
  const rows = await db.deliveryAssignment.findMany({
    where: { riderId, OR: [{ deliveredAt: null }, { deliveredAt: { gte: since } }], order: { status: { not: "CANCELLED" } } },
    orderBy: { assignedAt: "desc" },
    include: {
      order: {
        select: {
          id: true, orderNumber: true, status: true, customerName: true, customerPhone: true, addressLine: true,
          total: true, notes: true, paymentStatus: true, items: { select: { name: true, qtyMilli: true, unit: true } },
        },
      },
    },
  });
  const cashInHand = await riderPending(db, riderId);
  return { assignments: rows, cashInHand };
}

/** Cash collected minus deposits recorded in the cash book for this rider. */
export async function riderPending(client: Prisma.TransactionClient | typeof db, riderId: string) {
  const [collected, deposited] = await Promise.all([
    client.deliveryAssignment.aggregate({
      where: { riderId, codMethod: "CASH", deliveredAt: { not: null } }, _sum: { codCollected: true },
    }),
    client.cashbookEntry.aggregate({
      where: { type: "RIDER_COD_DEPOSIT", refType: RIDER_REF, refId: riderId }, _sum: { amount: true },
    }),
  ]);
  const c = collected._sum.codCollected ?? 0;
  const d = deposited._sum.amount ?? 0;
  return { collected: c, deposited: d, pending: c - d };
}

export interface DeliverInput {
  method: CodMethod;
  reference?: string | null;
}

/**
 * Rider marks an order delivered with COD collected. Creates the Payment, moves the order to DELIVERED
 * through the state machine, and posts UPI collections to the cash book UPI account.
 * Cash stays with the rider until the counter records the deposit. Idempotent.
 */
export async function markDelivered(orderId: string, riderId: string, input: DeliverInput) {
  return db.$transaction(async (tx) => {
    const assignment = await tx.deliveryAssignment.findUnique({ where: { orderId } });
    // Other riders' orders are indistinguishable from missing ones.
    if (!assignment || assignment.riderId !== riderId) throw new FulfilmentError("Order not found", 404);
    const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
    if (!locked) throw new FulfilmentError("Order not found", 404);
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
    if (assignment.deliveredAt) return { assignment, order, alreadyDelivered: true };
    if (!canTransitionOrder(order.status, "DELIVERED")) {
      throw new FulfilmentError(`Order is ${order.status}; it must be out for delivery first`, 409, "BAD_STATE");
    }
    const now = new Date();
    const prepaid = order.paymentStatus === "COLLECTED";
    const amount = prepaid ? 0 : order.total;

    const { count } = await tx.order.updateMany({ where: { id: orderId, status: "OUT_FOR_DELIVERY" }, data: { status: "DELIVERED" } });
    if (!count) throw new FulfilmentError("Order status changed concurrently", 409);

    if (amount > 0) {
      await tx.payment.create({
        data: {
          orderId, amount, method: input.method, status: "COLLECTED", reference: input.reference ?? null,
          tenderedAmount: input.method === "CASH" ? amount : null, changeAmount: input.method === "CASH" ? 0 : null,
          notes: "Collected by rider on delivery", recordedById: riderId, paidAt: now,
        },
      });
      if (input.method === "UPI") {
        await postCash(tx, {
          account: "UPI", direction: "IN", type: "SALE", amount, category: "online-cod",
          note: `UPI COD ${order.orderNumber}`, ref: { type: "ORDER", id: orderId }, actorId: riderId,
        });
      }
    }
    const updatedOrder = await tx.order.update({
      where: { id: orderId },
      data: {
        deliveredAt: now, paymentStatus: "COLLECTED",
        statusHistory: {
          create: {
            status: "DELIVERED", actorId: riderId,
            note: amount > 0 ? `Delivered; ${input.method} ₹${(amount / 100).toFixed(2)} collected by rider` : "Delivered (prepaid)",
          },
        },
      },
    });
    const updatedAssignment = await tx.deliveryAssignment.update({
      where: { orderId },
      data: { deliveredAt: now, codCollected: amount, codMethod: amount > 0 ? input.method : null, pickedUpAt: assignment.pickedUpAt ?? now },
    });
    return { assignment: updatedAssignment, order: updatedOrder, alreadyDelivered: false };
  });
}

/**
 * Counter records "rider deposited ₹X": RIDER_COD_DEPOSIT IN to the drawer (open shift when one exists)
 * and marks assignments deposited (oldest first, while fully covered).
 */
export async function recordRiderDeposit(riderId: string, amount: number, actorId: string, shiftId?: string | null) {
  if (!Number.isInteger(amount) || amount <= 0) throw new FulfilmentError("Deposit must be a positive amount", 400);
  return db.$transaction(async (tx) => {
    const rider = await tx.user.findUnique({ where: { id: riderId }, select: { role: true, name: true } });
    if (!rider || rider.role !== "RIDER") throw new FulfilmentError("Rider not found", 404);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rider-deposit:${riderId}`}))`;
    const { collected, deposited, pending } = await riderPending(tx, riderId);
    if (amount > pending) {
      throw new FulfilmentError(`Rider only owes ${(pending / 100).toFixed(2)}; cannot accept ${(amount / 100).toFixed(2)}`, 409, "OVER_DEPOSIT");
    }

    const actor = await tx.user.findUnique({ where: { id: actorId }, select: { role: true } });
    const isAdminOrManager = actor?.role === "ADMIN" || actor?.role === "MANAGER";

    const shift = shiftId
      ? await tx.shift.findFirst({ where: { id: shiftId, status: "OPEN" }, select: { id: true, cashierId: true } })
      : await tx.shift.findFirst({ where: { status: "OPEN", cashierId: actorId }, orderBy: { openedAt: "desc" }, select: { id: true, cashierId: true } });
    if (shiftId && !shift) throw new FulfilmentError("That shift is not open", 409);
    if (shift && shift.cashierId !== actorId && !isAdminOrManager) {
      throw new FulfilmentError("Cannot deposit into another cashier's shift", 403);
    }

    const entry = await postCash(tx, {
      account: "CASH_DRAWER", direction: "IN", type: "RIDER_COD_DEPOSIT", amount, paidTo: rider.name ?? undefined,
      note: `Rider ${rider.name ?? riderId} COD deposit`, ref: { type: RIDER_REF, id: riderId }, shiftId: shift?.id, actorId,
    });

    const now = new Date();
    const open = await tx.deliveryAssignment.findMany({
      where: { riderId, codMethod: "CASH", deliveredAt: { not: null } }, orderBy: { deliveredAt: "asc" },
      select: { id: true, codCollected: true, depositedAt: true },
    });
    const covered = deposited + amount;
    let running = 0;
    const toMark: string[] = [];
    for (const a of open) {
      running += a.codCollected;
      if (running <= covered && !a.depositedAt) toMark.push(a.id);
    }
    if (toMark.length) {
      await tx.deliveryAssignment.updateMany({
        where: { id: { in: toMark } }, data: { depositedAt: now, depositShiftId: shift?.id ?? null },
      });
    }
    return { entry, remaining: collected - covered, marked: toMark.length, shiftId: shift?.id ?? null };
  });
}
