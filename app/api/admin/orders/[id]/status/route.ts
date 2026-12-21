import type { CodMethod } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { postCash } from "@/lib/accounts/cashbook";
import { db } from "@/lib/db";
import { restoreInventoryAtomic } from "@/lib/inventory/concurrency";
import { canTransitionOrder, isOrderStatus } from "@/lib/orders/stateMachine";
import { releaseDeliverySlotAtomic } from "@/lib/deliverySlots";
import { sendOrderStatusPush } from "@/lib/push/expoPush";
import { logger } from "@/lib/logger";

export const maxDuration = 30;

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;
    const userRole = authCheck.user!.role;
    const actorId = authCheck.user!.id;

    const { id } = await params;
    const body = await request.json().catch(() => null);
    const { status, note, markPrinted } = body ?? {};

    if ((status === undefined && markPrinted !== true) ||
        (status !== undefined && !isOrderStatus(status)) ||
        (note != null && typeof note !== "string")) {
      return NextResponse.json(
        { error: "A valid status or markPrinted is required" },
        { status: 400 }
      );
    }

    const result = await db.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id },
        include: { items: true },
      });
      if (!order) return { error: "Order not found", status: 404 };

      if (status === "CANCELLED" && order.channel === "POS" && order.shiftId) {
        return { error: "Use the POS void endpoint to cancel this invoice", status: 409 };
      }

      if (status !== undefined) {
        if (!canTransitionOrder(order.status, status)) {
          return { error: `Cannot move order from ${order.status} to ${status}`, status: 409 };
        }
        const { count } = await tx.order.updateMany({
          where: { id, status: order.status },
          data: { status },
        });
        if (count === 0) return { error: "Order status changed concurrently", status: 409 };
      }

      if (status === "OUT_FOR_DELIVERY") {
        await tx.deliveryAssignment.updateMany({ where: { orderId: id, pickedUpAt: null }, data: { pickedUpAt: new Date() } });
      }

      const isDelivered = status === "DELIVERED";
      const isCancelled = status === "CANCELLED";
      const deliveredAt = isDelivered ? new Date() : undefined;

      if (isDelivered) {
        const assignment = await tx.deliveryAssignment.findUnique({ where: { orderId: id } });
        const uncollected = order.paymentStatus !== "COLLECTED" && order.total > 0;
        const collectedPayment = uncollected
          ? await tx.payment.findFirst({ where: { orderId: id, status: "COLLECTED" }, select: { id: true } })
          : null;

        if (assignment) {
          if (!assignment.deliveredAt) {
            const amount = uncollected ? order.total : 0;
            const codMethod: CodMethod = order.paymentMethod === "UPI" ? "UPI" : "CASH";
            if (amount > 0 && !collectedPayment) {
              await tx.payment.create({
                data: {
                  orderId: id,
                  amount,
                  method: codMethod,
                  status: "COLLECTED",
                  tenderedAmount: codMethod === "CASH" ? amount : null,
                  changeAmount: codMethod === "CASH" ? 0 : null,
                  notes: "Delivered; marked by admin",
                  recordedById: actorId,
                  paidAt: deliveredAt,
                },
              });
              if (codMethod === "UPI") {
                await postCash(tx, {
                  account: "UPI",
                  direction: "IN",
                  type: "SALE",
                  amount,
                  category: "online-cod",
                  note: `UPI COD ${order.orderNumber}`,
                  ref: { type: "ORDER", id },
                  actorId,
                });
              }
            }
            // Cash stays on the rider's COD tally until counter records the deposit.
            await tx.deliveryAssignment.update({
              where: { orderId: id },
              data: {
                deliveredAt,
                codCollected: amount,
                codMethod: amount > 0 ? codMethod : null,
                pickedUpAt: assignment.pickedUpAt ?? deliveredAt,
              },
            });
          }
        } else if (uncollected) {
          // Counter pickup (no DeliveryAssignment): record Payment + CashbookEntry.
          // Posts to CASH_DRAWER on the actor's/any open shift if one exists, otherwise CASH_DRAWER without a shift.
          if (!collectedPayment) {
            await tx.payment.create({
              data: {
                orderId: id,
                amount: order.total,
                method: order.paymentMethod,
                status: "COLLECTED",
                recordedById: actorId,
                paidAt: deliveredAt,
              },
            });
          }
          if (order.paymentMethod === "UPI") {
            await postCash(tx, {
              account: "UPI",
              direction: "IN",
              type: "SALE",
              amount: order.total,
              category: "online-cod",
              note: `Counter UPI ${order.orderNumber}`,
              ref: { type: "ORDER", id },
              actorId,
            });
          } else {
            let openShift = await tx.shift.findFirst({
              where: { status: "OPEN", cashierId: actorId },
              orderBy: { openedAt: "desc" },
              select: { id: true },
            });
            if (!openShift) {
              openShift = await tx.shift.findFirst({
                where: { status: "OPEN" },
                orderBy: { openedAt: "desc" },
                select: { id: true },
              });
            }
            await postCash(tx, {
              account: "CASH_DRAWER",
              direction: "IN",
              type: "SALE",
              amount: order.total,
              category: "online-cod",
              note: `Counter COD ${order.orderNumber}`,
              ref: { type: "ORDER", id },
              shiftId: openShift?.id,
              actorId,
            });
          }
        }
      }

      if (isCancelled) {
        // 1. Restore product stock atomically
        const validItems = order.items
          .filter((item) => Boolean(item.productId))
          .map((item) => ({ productId: item.productId!, qtyMilli: item.qtyMilli }));
        if (validItems.length > 0) {
          await restoreInventoryAtomic(tx, validItems, {
            referenceId: order.id,
            reason: note || `Admin/Manager cancelled order ${order.orderNumber}`,
            actorId,
          });
        }

        // 2. Update linked payment records to REFUNDED
        await tx.payment.updateMany({
          where: { orderId: id },
          data: { status: "REFUNDED" },
        });

        // 3. Refund redeemed tokens to customer
        if (order.tokensRedeemed > 0 && order.userId) {
          await tx.user.update({
            where: { id: order.userId },
            data: { tokenBalance: { increment: order.tokensRedeemed } },
          });
        }

        // 3. Reverse tokens earned from this order
        if (order.tokensEarned > 0 && order.userId) {
          const currentUser = await tx.user.findUnique({
            where: { id: order.userId },
            select: { tokenBalance: true },
          });
          const currentBalance = currentUser?.tokenBalance ?? 0;
          const newBalance = Math.max(0, currentBalance - order.tokensEarned);
          await tx.user.update({
            where: { id: order.userId },
            data: { tokenBalance: newBalance },
          });
        }

        // 4. Revert coupon usage count
        if (order.couponCode) {
          await tx.coupon.updateMany({
            where: { code: order.couponCode, usedCount: { gt: 0 } },
            data: { usedCount: { decrement: 1 } },
          });
        }

        // 5. Release booked delivery slot if any
        if (order.deliverySlotId) {
          await releaseDeliverySlotAtomic(tx, order.deliverySlotId);
        }
      }

      const updatedOrder = await tx.order.update({
        where: { id },
        data: {
          ...(markPrinted === true && { printedAt: new Date() }),
          ...(isDelivered && {
            deliveredAt,
            paymentStatus: "COLLECTED",
          }),
          ...(isCancelled && {
            paymentStatus: order.paymentStatus === "COLLECTED" ? "REFUNDED" : "FAILED",
          }),
          ...(status && {
            statusHistory: {
              create: {
                status,
                actorId,
                note: note || `Status updated to ${status} by ${userRole.toLowerCase()}`,
              },
            },
          }),
        },
        include: {
          items: true,
          statusHistory: { orderBy: { at: "asc" } },
        },
      });
      return { order: updatedOrder };
    });

    if (result.error) return NextResponse.json({ error: result.error }, { status: result.status });

    if (
      status &&
      result.order &&
      result.order.channel !== "POS" &&
      result.order.userId
    ) {
      void sendOrderStatusPush({
        orderId: result.order.id,
        orderNumber: result.order.orderNumber,
        userId: result.order.userId,
        status,
      }).catch((err) => {
        logger.error({ err, orderId: result.order.id }, "Order status push failed");
      });
    }

    return NextResponse.json({ order: result.order });
  } catch (error) {
    console.error("PATCH /api/admin/orders/[id]/status error:", error);
    return NextResponse.json(
      { error: "Failed to update order status" },
      { status: 500 }
    );
  }
}
