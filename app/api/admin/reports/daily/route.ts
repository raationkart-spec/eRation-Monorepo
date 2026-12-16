import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";

function getKolkataDayBounds(dateStr?: string | null): {
  dateLabel: string;
  start: Date;
  end: Date;
} {
  let target = dateStr?.trim();
  if (!target || !/^\d{4}-\d{2}-\d{2}$/.test(target)) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === "year")?.value || "2026";
    const m = parts.find((p) => p.type === "month")?.value || "01";
    const d = parts.find((p) => p.type === "day")?.value || "01";
    target = `${y}-${m}-${d}`;
  }

  // Asia/Kolkata is UTC+05:30 (no DST)
  const start = new Date(`${target}T00:00:00.000+05:30`);
  const end = new Date(`${target}T23:59:59.999+05:30`);
  return { dateLabel: target, start, end };
}

/**
 * GET /api/admin/reports/daily?date=YYYY-MM-DD
 * Returns daily Online vs POS revenue, Cash/UPI/Card/COD settlement totals,
 * and expected cash-in-drawer for store reconciliation.
 */
export async function GET(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;

    const { searchParams } = new URL(request.url);
    const { dateLabel, start, end } = getKolkataDayBounds(searchParams.get("date"));

    const orders = await db.order.findMany({
      where: {
        createdAt: { gte: start, lte: end },
      },
      include: {
        payments: true,
      },
      orderBy: { createdAt: "desc" },
    });

    const summary = {
      date: dateLabel,
      totalOrders: 0,
      grossRevenue: 0,
      cancelledOrders: 0,
      cancelledValue: 0,
      channels: {
        POS: { count: 0, revenue: 0 },
        ONLINE_MOBILE: { count: 0, revenue: 0 },
        ONLINE_WEB: { count: 0, revenue: 0 },
      },
      payments: {
        POS_CASH: 0,
        POS_UPI: 0,
        POS_CARD: 0,
        POS_OTHER: 0,
        ONLINE_COD_COLLECTED: 0,
        ONLINE_COD_PENDING: 0,
      },
      expectedCashInDrawer: 0,
    };

    for (const order of orders) {
      if (order.status === "CANCELLED") {
        summary.cancelledOrders += 1;
        summary.cancelledValue += order.total;
        continue;
      }

      summary.totalOrders += 1;
      summary.grossRevenue += order.total;

      if (order.channel === "POS") {
        summary.channels.POS.count += 1;
        summary.channels.POS.revenue += order.total;

        if (order.paymentMethod === "CASH") summary.payments.POS_CASH += order.total;
        else if (order.paymentMethod === "UPI") summary.payments.POS_UPI += order.total;
        else if (order.paymentMethod === "CARD") summary.payments.POS_CARD += order.total;
        else summary.payments.POS_OTHER += order.total;
      } else {
        if (order.channel === "ONLINE_MOBILE") {
          summary.channels.ONLINE_MOBILE.count += 1;
          summary.channels.ONLINE_MOBILE.revenue += order.total;
        } else {
          summary.channels.ONLINE_WEB.count += 1;
          summary.channels.ONLINE_WEB.revenue += order.total;
        }

        if (order.paymentStatus === "COLLECTED" || order.status === "DELIVERED") {
          summary.payments.ONLINE_COD_COLLECTED += order.total;
        } else {
          summary.payments.ONLINE_COD_PENDING += order.total;
        }
      }
    }

    summary.expectedCashInDrawer =
      summary.payments.POS_CASH + summary.payments.ONLINE_COD_COLLECTED;

    return NextResponse.json({
      summary,
      orders: orders.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        channel: o.channel,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        status: o.status,
        paymentMethod: o.paymentMethod,
        paymentStatus: o.paymentStatus,
        total: o.total,
        createdAt: o.createdAt,
        printedAt: o.printedAt,
      })),
    });
  } catch (error) {
    console.error("GET /api/admin/reports/daily error:", error);
    return NextResponse.json(
      { error: "Failed to generate daily report" },
      { status: 500 }
    );
  }
}
