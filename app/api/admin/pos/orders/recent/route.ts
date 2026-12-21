import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";

export async function GET(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER", "CASHIER"]);
    if (!authCheck.authorized) {
      return authCheck.response!;
    }

    const { searchParams } = new URL(request.url);
    const limit = Math.min(50, Math.max(1, parseInt(searchParams.get("limit") || "25", 10)));

    const orders = await db.order.findMany({
      where: {
        channel: "POS",
        type: "SALE",
      },
      include: {
        items: true,
        payments: {
          include: {
            recordedBy: {
              select: { id: true, name: true, email: true },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
    });

    const formattedOrders = orders.map((o) => ({
      id: o.id,
      shiftId: o.shiftId,
      invoiceNumber: o.invoiceNumber,
      orderNumber: o.orderNumber,
      total: o.total,
      subtotal: o.subtotal,
      paymentMethod: o.paymentMethod,
      paymentStatus: o.paymentStatus,
      status: o.status,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      itemCount: o.items.reduce((acc, i) => acc + i.quantity, 0),
      createdAt: o.createdAt.toISOString(),
      cashierName: o.payments[0]?.recordedBy?.name || "Cashier",
    }));

    return NextResponse.json({ orders: formattedOrders });
  } catch (error) {
    console.error("GET /api/admin/pos/orders/recent error:", error);
    return NextResponse.json(
      { error: "Failed to fetch recent POS orders" },
      { status: 500 }
    );
  }
}
