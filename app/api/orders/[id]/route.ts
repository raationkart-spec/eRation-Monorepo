import { logger } from "@/lib/logger";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getClientIp, rateLimitAsync } from "@/lib/rateLimit";
import { canAccessOrder, readOrderAccessToken, resolveRequester } from "@/lib/orders/access";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await rateLimitAsync(`order-read:${getClientIp(request)}`, 60, 60_000))) {
      return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
    }
    const { id } = await params;
    const requester = await resolveRequester(request);
    const providedToken = readOrderAccessToken(request);

    if (!requester && !providedToken) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const found = await db.order.findUnique({
      where: { id },
      include: {
        items: true,
        statusHistory: { orderBy: { at: "asc" } },
        deliverySlot: { select: { id: true, date: true, startTime: true, endTime: true } },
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

    // Same response for "missing" and "not yours" so order ids can't be probed.
    if (!found || !canAccessOrder(found, requester, providedToken)) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }
    const { accessToken: _accessToken, ...order } = found;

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
    logger.error({ err: error }, "GET /api/orders/[id] error");
    return NextResponse.json(
      { error: "Failed to fetch order" },
      { status: 500 }
    );
  }
}
