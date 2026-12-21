import { withReceiptQuantities } from "@/lib/inventory/quantity";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { invoiceReceipt } from "@/lib/pos/invoiceReceipt";
import { storeConfig } from "@/lib/pos/operations";
import { formatReceipt } from "@/lib/pos/receiptFormatter";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER", "CASHIER"]);
    if (!authCheck.authorized) {
      return authCheck.response!;
    }

    const { id } = await params;
    if (!id || typeof id !== "string") {
      return NextResponse.json({ error: "Order ID is required" }, { status: 400 });
    }

    // Look up receipts by ID, tracking number, or invoice number.
    const order = await db.order.findFirst({
      where: {
        ...(authCheck.user?.role === "CASHIER" && { channel: "POS" }),
        OR: [{ id }, { orderNumber: id }, { invoiceNumber: id }],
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
        user: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    if (order.channel === "POS" && order.shiftId) {
      const config = await storeConfig(db, order.storeId);
      const receipt = invoiceReceipt(order, order.payments, config, order.payments[0]?.recordedBy?.name, null);
      return NextResponse.json({ success: true, receipt });
    }

    const receipt = formatReceipt({
      order: withReceiptQuantities(order),
      payment: order.payments?.[0],
      cashierName: order.payments?.[0]?.recordedBy?.name || order.user?.name || "Cashier",
    });

    return NextResponse.json({ success: true, receipt });
  } catch (error) {
    console.error("GET /api/admin/pos/orders/[id]/receipt error:", error);
    return NextResponse.json(
      { error: "Failed to fetch receipt" },
      { status: 500 }
    );
  }
}
