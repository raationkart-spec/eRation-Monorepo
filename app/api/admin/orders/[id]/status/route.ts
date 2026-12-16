import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { restoreInventoryAtomic } from "@/lib/inventory/concurrency";
import type { OrderStatus } from "@prisma/client";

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
    const body = await request.json();
    const {
      status,
      note,
      markPrinted,
    }: { status?: OrderStatus; note?: string; markPrinted?: boolean } = body;

    if (!status && !markPrinted) {
      return NextResponse.json(
        { error: "Status or markPrinted is required" },
        { status: 400 }
      );
    }

    const order = await db.order.findUnique({
      where: { id },
      include: { items: true },
    });

    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    const isDelivered = status === "DELIVERED";
    const isCancelled = status === "CANCELLED";

    const updatedOrder = await db.$transaction(async (tx) => {
      // If order is cancelled, restore product stock, refund/reverse tokens, and revert coupon
      // Strictly idempotent: only restores stock if the order was not already cancelled!
      if (isCancelled && order.status !== "CANCELLED") {
        // 1. Restore product stock atomically
        const validItems = order.items
          .filter((item) => Boolean(item.productId))
          .map((item) => ({ productId: item.productId!, quantity: item.quantity }));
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
      }

      return await tx.order.update({
        where: { id },
        data: {
          ...(status && { status }),
          ...(markPrinted && { printedAt: new Date() }),
          ...(isDelivered && {
            deliveredAt: new Date(),
            paymentStatus: "COLLECTED",
          }),
          ...(isCancelled && {
            paymentStatus: order.paymentStatus === "COLLECTED" ? "REFUNDED" : "FAILED",
          }),
          ...(status && {
            statusHistory: {
              create: {
                status,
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
    });

    return NextResponse.json({ order: updatedOrder });
  } catch (error) {
    console.error("PATCH /api/admin/orders/[id]/status error:", error);
    return NextResponse.json(
      { error: "Failed to update order status" },
      { status: 500 }
    );
  }
}
