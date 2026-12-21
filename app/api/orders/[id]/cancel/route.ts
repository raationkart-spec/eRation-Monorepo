import { logger } from "@/lib/logger";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getClientIp, rateLimitAsync } from "@/lib/rateLimit";
import { restoreInventoryAtomic } from "@/lib/inventory/concurrency";
import { canAccessOrder, readOrderAccessToken, resolveRequester } from "@/lib/orders/access";
import { releaseDeliverySlotAtomic } from "@/lib/deliverySlots";
import { sendOrderStatusPush } from "@/lib/push/expoPush";

export const maxDuration = 30;

const CANCELLABLE_STATUSES = ["PLACED"] as const;

class CancelConflictError extends Error {}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await rateLimitAsync(`order-cancel:${getClientIp(request)}`, 60, 60_000))) {
      return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
    }
    const { id } = await params;
    const requester = await resolveRequester(request);
    const providedToken = readOrderAccessToken(request);

    if (!requester && !providedToken) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const order = await db.order.findUnique({
      where: { id },
      include: { items: true },
    });

    if (!order || !canAccessOrder(order, requester, providedToken)) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    if (!CANCELLABLE_STATUSES.includes(order.status as any)) {
      return NextResponse.json(
        { error: `Order cannot be cancelled as it is already ${order.status}` },
        { status: 400 }
      );
    }

    // Atomic cancellation transaction: revert stock, tokens, and coupon
    const updatedOrder = await db.$transaction(async (tx) => {
      // 0. Claim the cancellation atomically: only one concurrent request can win.
      const claimed = await tx.order.updateMany({
        where: { id, status: { in: [...CANCELLABLE_STATUSES] } },
        data: { status: "CANCELLED" },
      });
      if (claimed.count !== 1) {
        throw new CancelConflictError();
      }

      // 1. Revert product stock using shared atomic restoration (aggregates duplicate lines, sorts IDs)
      const validItems = order.items
        .filter((item) => Boolean(item.productId))
        .map((item) => ({ productId: item.productId!, qtyMilli: item.qtyMilli }));
      if (validItems.length > 0) {
        await restoreInventoryAtomic(tx, validItems, {
          referenceId: order.id,
          reason: `Customer cancelled order ${order.orderNumber}`,
          actorId: order.userId,
        });
      }

      // 2. Refund redeemed tokens to customer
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

      // 4b. Release booked delivery slot if any
      if (order.deliverySlotId) {
        await releaseDeliverySlotAtomic(tx, order.deliverySlotId);
      }

      // 5. Update linked payment records if collected
      if (order.paymentStatus === "COLLECTED") {
        await tx.payment.updateMany({
          where: { orderId: id },
          data: { status: "REFUNDED" },
        });
      }

      // 6. Update order status
      return await tx.order.update({
        where: { id },
        data: {
          paymentStatus: order.paymentStatus === "COLLECTED" ? "REFUNDED" : order.paymentStatus,
          statusHistory: {
            create: {
              status: "CANCELLED",
              note: "Cancelled by customer",
            },
          },
        },
        include: {
          items: true,
          statusHistory: { orderBy: { at: "asc" } },
        },
      });
    });

    if (updatedOrder.userId && updatedOrder.channel !== "POS") {
      void sendOrderStatusPush({
        orderId: updatedOrder.id,
        orderNumber: updatedOrder.orderNumber,
        userId: updatedOrder.userId,
        status: "CANCELLED",
      }).catch((err) => {
        logger.error({ err, orderId: updatedOrder.id }, "Customer cancel push failed");
      });
    }

    return NextResponse.json({ order: updatedOrder });
  } catch (error) {
    if (error instanceof CancelConflictError) {
      return NextResponse.json(
        { error: "Order was already cancelled or is no longer cancellable" },
        { status: 409 }
      );
    }
    logger.error({ err: error }, "POST /api/orders/[id]/cancel error");
    return NextResponse.json(
      { error: "Failed to cancel order" },
      { status: 500 }
    );
  }
}
