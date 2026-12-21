import { wholeUnits } from "@/lib/inventory/quantity";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";

/**
 * GET /api/admin/pos/online-queue
 * Returns active incoming online app/web orders (PLACED, CONFIRMED, PACKED)
 * for the store counter workstation.
 * Only ADMIN and MANAGER can Accept & Print or Cancel; CASHIER has read-only visibility.
 */
export async function GET() {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER", "CASHIER"]);
    if (!authCheck.authorized) return authCheck.response!;

    const orders = await db.order.findMany({
      where: {
        channel: { in: ["ONLINE_MOBILE", "ONLINE_WEB"] },
        status: { in: ["PLACED", "CONFIRMED", "PACKED"] },
      },
      include: {
        items: {
          include: {
            product: {
              select: {
                itemCode: true,
                stockMilli: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: "asc" },
      take: 50,
    });

    const role = authCheck.user!.role;

    return NextResponse.json({
      canAcceptAndPrint: role === "ADMIN" || role === "MANAGER",
      pendingCount: orders.filter((o) => o.status === "PLACED").length,
      orders: orders.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        channel: o.channel,
        status: o.status,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        addressLine: o.addressLine,
        paymentMethod: o.paymentMethod,
        paymentStatus: o.paymentStatus,
        subtotal: o.subtotal,
        deliveryFee: o.deliveryFee,
        platformFee: o.platformFee,
        discount: o.discount,
        tokenDiscount: o.tokenDiscount,
        total: o.total,
        notes: o.notes,
        printedAt: o.printedAt,
        createdAt: o.createdAt,
        items: o.items.map((i) => ({
          id: i.id,
          productId: i.productId,
          name: i.name,
          unit: i.unit,
          quantity: i.quantity,
          qtyMilli: i.qtyMilli,
          price: i.price,
          subtotal: i.subtotal,
          itemCode: i.product?.itemCode || null,
          currentStock: i.product ? wholeUnits(i.product.stockMilli) : null,
          currentStockMilli: i.product?.stockMilli ?? null,
        })),
      })),
    });
  } catch (error) {
    console.error("GET /api/admin/pos/online-queue error:", error);
    return NextResponse.json(
      { error: "Failed to load online orders queue" },
      { status: 500 }
    );
  }
}
