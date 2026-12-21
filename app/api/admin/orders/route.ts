import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";

export async function GET(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;

    const { searchParams } = new URL(request.url);
    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit")) || 50));
    const cursor = searchParams.get("cursor")?.trim() || undefined;
    const status = searchParams.get("status")?.trim() || undefined;
    const channel = searchParams.get("channel")?.trim() || undefined;
    const q = searchParams.get("q")?.trim() || undefined;

    const where: any = {};
    if (status && status !== "ALL") where.status = status;
    if (channel && channel !== "ALL") where.channel = channel;
    if (q) {
      where.OR = [
        { orderNumber: { contains: q, mode: "insensitive" } },
        { customerName: { contains: q, mode: "insensitive" } },
        { customerPhone: { contains: q } },
      ];
    }

    const orders = await db.order.findMany({
      where,
      include: {
        items: true,
        statusHistory: { orderBy: { at: "asc" } },
        deliverySlot: { select: { id: true, date: true, startTime: true, endTime: true } },
      },
      orderBy: { createdAt: "desc" },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = orders.length > limit;
    const pageOrders = hasMore ? orders.slice(0, limit) : orders;
    const nextCursor = hasMore ? pageOrders[pageOrders.length - 1]?.id : null;

    const formattedOrders = pageOrders.map((o) => {
      const parts = o.addressLine ? o.addressLine.split(", ") : [];
      return {
        id: o.id,
        orderNumber: o.orderNumber,
        channel: o.channel,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        address: {
          name: o.customerName,
          phone: o.customerPhone,
          line1: parts[0] || o.addressLine || "Address",
          line2: parts[1] || "",
          city: "Siliguri",
          state: "West Bengal",
          pincode: o.addressLine?.slice(-6) || "734001",
        },
        status: o.status,
        paymentMethod: o.paymentMethod,
        paymentStatus: o.paymentStatus,
        subtotal: o.subtotal,
        deliveryFee: o.deliveryFee,
        discount: o.discount,
        total: o.total,
        notes: o.notes || undefined,
        createdAt: o.createdAt.toISOString(),
        deliveredAt: o.deliveredAt ? o.deliveredAt.toISOString() : undefined,
        printedAt: o.printedAt ? o.printedAt.toISOString() : undefined,
        deliverySlotId: o.deliverySlotId ?? null,
        deliverySlot: o.deliverySlot
          ? {
              id: o.deliverySlot.id,
              date: o.deliverySlot.date.toISOString().slice(0, 10),
              startTime: o.deliverySlot.startTime,
              endTime: o.deliverySlot.endTime,
            }
          : null,
        items: o.items.map((i) => ({
          productId: i.productId || i.id,
          name: i.name,
          unit: i.unit,
          emoji: i.emoji,
          price: i.price,
          mrp: i.mrp,
          quantity: i.quantity,
          subtotal: i.subtotal,
        })),
        statusHistory: o.statusHistory.map((h) => ({
          status: h.status,
          note: h.note || undefined,
          at: h.at.toISOString(),
        })),
      };
    });

    return NextResponse.json({
      orders: formattedOrders,
      nextCursor,
      hasMore,
    });
  } catch (error: any) {
    console.error("GET /api/admin/orders error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to fetch admin orders" },
      { status: 500 }
    );
  }
}
