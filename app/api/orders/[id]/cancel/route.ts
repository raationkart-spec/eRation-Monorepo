import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { restoreInventoryAtomic } from "@/lib/inventory/concurrency";
import { verifyMobileToken } from "@/lib/auth/mobileToken";

export const maxDuration = 30;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await auth();

    const order = await db.order.findUnique({
      where: { id },
      include: { items: true, user: true },
    });

    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    const { searchParams } = new URL(request.url);
    const body = await request.json().catch(() => ({}));
    const emailParam = (body?.email || searchParams.get("email"))?.toLowerCase()?.trim();
    const phoneParam = (body?.phone || searchParams.get("phone"))?.trim();

    const mobileAuth = verifyMobileToken(request.headers.get("authorization"));
    const sessionRole = (session?.user as any)?.role || mobileAuth?.role;
    const authenticatedUserId = session?.user?.id || mobileAuth?.sub || null;

    let isOwner = false;
    if (sessionRole === "ADMIN" || sessionRole === "MANAGER") {
      isOwner = true;
    } else if (authenticatedUserId && order.userId && order.userId === authenticatedUserId) {
      isOwner = true;
    } else {
      // Guest or tokenless verification: strictly require matching phone or user email
      const cleanPhone = phoneParam ? phoneParam.replace(/\D/g, "").slice(-10) : "";
      const orderPhone = order.customerPhone ? order.customerPhone.replace(/\D/g, "").slice(-10) : "";
      const matchesPhone = Boolean(cleanPhone && orderPhone && cleanPhone === orderPhone);
      const matchesEmail = Boolean(
        emailParam &&
        order.user?.email &&
        order.user.email.toLowerCase() === emailParam
      );
      if (matchesPhone || matchesEmail) {
        isOwner = true;
      }
    }

    if (!isOwner) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    if (order.status !== "PLACED") {
      return NextResponse.json(
        { error: `Order cannot be cancelled as it is already ${order.status}` },
        { status: 400 }
      );
    }

    // Atomic cancellation transaction: revert stock, tokens, and coupon
    const updatedOrder = await db.$transaction(async (tx) => {
      // 1. Revert product stock using shared atomic restoration (aggregates duplicate lines, sorts IDs)
      const validItems = order.items
        .filter((item) => Boolean(item.productId))
        .map((item) => ({ productId: item.productId!, quantity: item.quantity }));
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
          status: "CANCELLED",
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

    return NextResponse.json({ order: updatedOrder });
  } catch (error) {
    console.error("POST /api/orders/[id]/cancel error:", error);
    return NextResponse.json(
      { error: "Failed to cancel order" },
      { status: 500 }
    );
  }
}
