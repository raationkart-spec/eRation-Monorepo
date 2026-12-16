import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { verifyMobileToken } from "@/lib/auth/mobileToken";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await auth();
    const mobileAuth = verifyMobileToken(request.headers.get("authorization"));

    const order = await db.order.findUnique({
      where: { id },
      include: {
        items: true,
        statusHistory: { orderBy: { at: "asc" } },
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
          },
        },
      },
    });

    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    const role = (session?.user as any)?.role || mobileAuth?.role;
    const isStaff = role === "ADMIN" || role === "MANAGER";
    const authenticatedUserId = session?.user?.id || mobileAuth?.sub || null;

    const { searchParams } = new URL(request.url);
    const emailParam = searchParams.get("email");
    const phoneParam = searchParams.get("phone");

    const isOwner =
      !order.userId ||
      (authenticatedUserId && order.userId === authenticatedUserId) ||
      (emailParam && order.user?.email?.toLowerCase() === emailParam.trim().toLowerCase()) ||
      (phoneParam && order.customerPhone?.includes(phoneParam.trim().slice(-10)));

    if (!isStaff && !isOwner) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const parts = order.addressLine ? order.addressLine.split(", ") : [];
    const formattedOrder = {
      ...order,
      address: {
        name: order.customerName,
        phone: order.customerPhone,
        line1: parts[0] || order.addressLine || "Address",
        line2: parts[1] || "",
        city: "Siliguri",
        state: "West Bengal",
        pincode: order.addressLine?.slice(-6) || "734001",
      },
    };

    return NextResponse.json({ order: formattedOrder });
  } catch (error) {
    console.error("GET /api/orders/[id] error:", error);
    return NextResponse.json(
      { error: "Failed to fetch order" },
      { status: 500 }
    );
  }
}
