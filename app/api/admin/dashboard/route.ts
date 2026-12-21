import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { storeInfo } from "@/lib/storeInfo";
import { addDays, istDateStr, istRangeBounds } from "@/lib/reports/ist";
import { istCol, ts } from "@/lib/reports/sql";
import { buildOwnerDigest, formatDigestWhatsAppText } from "@/lib/reports/owner-digest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;

    const todayStr = istDateStr(new Date());
    const yesterdayStr = addDays(todayStr, -1);
    const lastWeekStr = addDays(todayStr, -7);
    const expiryCutoff = addDays(todayStr, 30);

    const todayBounds = istRangeBounds(todayStr, todayStr);
    const yestBounds = istRangeBounds(yesterdayStr, yesterdayStr);
    const lwBounds = istRangeBounds(lastWeekStr, lastWeekStr);

    const [
      [todayAgg],
      [yestAgg],
      [lwAgg],
      [profitAgg],
      hourlyRaw,
      topItems,
      openShifts,
      [receivablesAgg],
      [lowStockCountRow],
      lowStockItems,
      [expiringCountRow],
      expiringItems,
      pendingOnlineOrders,
      recentOrders,
      digest,
    ] = await Promise.all([
      db.$queryRaw<{ revenue: number; bills: number }[]>(Prisma.sql`
        SELECT
          COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN o.total ELSE -o.total END), 0)::float8 AS revenue,
          (COUNT(*) FILTER (WHERE o.type = 'SALE'))::int AS bills
        FROM "Order" o
        WHERE o."createdAt" >= ${ts(todayBounds.start)} AND o."createdAt" < ${ts(todayBounds.endExclusive)}
          AND o.status <> 'CANCELLED'
      `),
      db.$queryRaw<{ revenue: number; bills: number }[]>(Prisma.sql`
        SELECT
          COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN o.total ELSE -o.total END), 0)::float8 AS revenue,
          (COUNT(*) FILTER (WHERE o.type = 'SALE'))::int AS bills
        FROM "Order" o
        WHERE o."createdAt" >= ${ts(yestBounds.start)} AND o."createdAt" < ${ts(yestBounds.endExclusive)}
          AND o.status <> 'CANCELLED'
      `),
      db.$queryRaw<{ revenue: number; bills: number }[]>(Prisma.sql`
        SELECT
          COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN o.total ELSE -o.total END), 0)::float8 AS revenue,
          (COUNT(*) FILTER (WHERE o.type = 'SALE'))::int AS bills
        FROM "Order" o
        WHERE o."createdAt" >= ${ts(lwBounds.start)} AND o."createdAt" < ${ts(lwBounds.endExclusive)}
          AND o.status <> 'CANCELLED'
      `),
      db.$queryRaw<{ profit: number; costedRevenue: number; uncostedLines: number }[]>(Prisma.sql`
        SELECT
          COALESCE(SUM(
            CASE WHEN oi."costAtSale" IS NOT NULL THEN
              (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END)
              * (COALESCE(oi."netAtSale", oi.subtotal - oi.discount - oi."billDiscount") - ROUND(oi."costAtSale"::numeric * oi."qtyMilli" / 1000))
            ELSE 0 END
          ), 0)::float8 AS profit,
          COALESCE(SUM(
            CASE WHEN oi."costAtSale" IS NOT NULL THEN
              (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END) * COALESCE(oi."netAtSale", oi.subtotal - oi.discount - oi."billDiscount")
            ELSE 0 END
          ), 0)::float8 AS "costedRevenue",
          (COUNT(*) FILTER (WHERE oi."costAtSale" IS NULL))::int AS "uncostedLines"
        FROM "OrderItem" oi
        JOIN "Order" o ON o.id = oi."orderId"
        WHERE o."createdAt" >= ${ts(todayBounds.start)} AND o."createdAt" < ${ts(todayBounds.endExclusive)}
          AND o.status <> 'CANCELLED'
      `),
      db.$queryRaw<{ hour: number; revenue: number; bills: number }[]>(Prisma.sql`
        SELECT
          EXTRACT(HOUR FROM ${istCol('o."createdAt"')})::int AS hour,
          COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN o.total ELSE -o.total END), 0)::float8 AS revenue,
          (COUNT(*) FILTER (WHERE o.type = 'SALE'))::int AS bills
        FROM "Order" o
        WHERE o."createdAt" >= ${ts(todayBounds.start)} AND o."createdAt" < ${ts(todayBounds.endExclusive)}
          AND o.status <> 'CANCELLED'
        GROUP BY 1
        ORDER BY 1 ASC
      `),
      db.$queryRaw<
        { name: string; unit: string; qtyMilli: number; uom: string; revenue: number; profit: number | null }[]
      >(Prisma.sql`
        SELECT
          MAX(oi.name) AS name,
          MAX(oi.unit) AS unit,
          COALESCE(SUM(oi."qtyMilli"), 0)::float8 AS "qtyMilli",
          LOWER(COALESCE(MAX(p.uom::text), 'pcs')) AS uom,
          COALESCE(SUM(COALESCE(oi."netAtSale", oi.subtotal - oi.discount - oi."billDiscount")), 0)::float8 AS revenue,
          CASE WHEN COUNT(*) FILTER (WHERE oi."costAtSale" IS NOT NULL) > 0 THEN
            (SUM(COALESCE(oi."netAtSale", oi.subtotal - oi.discount - oi."billDiscount")) FILTER (WHERE oi."costAtSale" IS NOT NULL)
              - ROUND(SUM(oi."costAtSale"::numeric * oi."qtyMilli" / 1000)))::float8
          ELSE NULL END AS profit
        FROM "OrderItem" oi
        JOIN "Order" o ON o.id = oi."orderId"
        LEFT JOIN "Product" p ON p.id = oi."productId"
        WHERE o."createdAt" >= ${ts(todayBounds.start)} AND o."createdAt" < ${ts(todayBounds.endExclusive)}
          AND o.status <> 'CANCELLED'
          AND o.type = 'SALE'
        GROUP BY COALESCE(oi."productId", oi.name)
        ORDER BY revenue DESC, name ASC
        LIMIT 10
      `),
      db.$queryRaw<
        {
          id: string;
          terminalName: string;
          cashierName: string;
          openedAt: Date;
          openingFloat: number;
          expectedCash: number;
        }[]
      >(Prisma.sql`
        SELECT
          s.id,
          t.name AS "terminalName",
          COALESCE(u.name, u.email, 'Cashier') AS "cashierName",
          s."openedAt",
          s."openingFloat"::float8 AS "openingFloat",
          s."expectedCash"::float8 AS "expectedCash"
        FROM "Shift" s
        JOIN "Terminal" t ON t.id = s."terminalId"
        JOIN "User" u ON u.id = s."cashierId"
        WHERE s."storeId" = 'main' AND s.status = 'OPEN'
        ORDER BY s."openedAt" ASC
      `),
      db.$queryRaw<{ total: number; count: number }[]>(Prisma.sql`
        SELECT
          COALESCE(SUM(balance), 0)::float8 AS total,
          COUNT(*)::int AS count
        FROM "Party"
        WHERE balance > 0
      `),
      db.$queryRaw<{ cnt: number }[]>(Prisma.sql`
        SELECT COUNT(*)::int AS cnt
        FROM "Product"
        WHERE "isActive" = true AND "storeId" = 'main' AND "stockMilli" <= "lowStockMilli"
      `),
      db.$queryRaw<{ id: string; name: string; unit: string; emoji: string; stockMilli: number; uom: string }[]>(Prisma.sql`
        SELECT id, name, unit, emoji, "stockMilli"::int AS "stockMilli", LOWER(uom::text) AS uom
        FROM "Product"
        WHERE "isActive" = true AND "storeId" = 'main' AND "stockMilli" <= "lowStockMilli"
        ORDER BY "stockMilli" ASC, name ASC
        LIMIT 10
      `),
      db.$queryRaw<{ cnt: number }[]>(Prisma.sql`
        SELECT COUNT(*)::int AS cnt
        FROM "Batch" b
        JOIN "Product" p ON p.id = b."productId"
        WHERE p."isActive" = true AND p."storeId" = 'main'
          AND b."qtyMilli" > 0
          AND b."expiryDate" IS NOT NULL
          AND b."expiryDate" <= ${expiryCutoff}::date
      `),
      db.$queryRaw<{ id: string; name: string; batchNo: string; expiryDate: string; qtyMilli: number; uom: string }[]>(Prisma.sql`
        SELECT
          b.id,
          p.name,
          b."batchNo",
          to_char(b."expiryDate", 'YYYY-MM-DD') AS "expiryDate",
          b."qtyMilli"::int AS "qtyMilli",
          LOWER(p.uom::text) AS uom
        FROM "Batch" b
        JOIN "Product" p ON p.id = b."productId"
        WHERE p."isActive" = true AND p."storeId" = 'main'
          AND b."qtyMilli" > 0
          AND b."expiryDate" IS NOT NULL
          AND b."expiryDate" <= ${expiryCutoff}::date
        ORDER BY b."expiryDate" ASC
        LIMIT 10
      `),
      db.order.count({
        where: {
          channel: { in: ["ONLINE_WEB", "ONLINE_MOBILE"] },
          status: { in: ["PLACED", "CONFIRMED", "PACKED", "OUT_FOR_DELIVERY"] },
        },
      }),
      db.order.findMany({
        take: 8,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          orderNumber: true,
          invoiceNumber: true,
          customerName: true,
          total: true,
          status: true,
          channel: true,
          createdAt: true,
        },
      }),
      buildOwnerDigest(db, todayStr, storeInfo.brandName),
    ]);

    const hourMap = new Map(hourlyRaw.map((h) => [h.hour, h]));
    const hourlySparkline = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      revenue: hourMap.get(hour)?.revenue ?? 0,
      bills: hourMap.get(hour)?.bills ?? 0,
    }));

    return NextResponse.json(
      {
        date: todayStr,
        comparison: {
          today: { revenue: todayAgg?.revenue ?? 0, bills: todayAgg?.bills ?? 0 },
          yesterday: { revenue: yestAgg?.revenue ?? 0, bills: yestAgg?.bills ?? 0 },
          lastWeekSameDay: { revenue: lwAgg?.revenue ?? 0, bills: lwAgg?.bills ?? 0 },
        },
        grossProfitToday: {
          profit: profitAgg?.profit ?? 0,
          costedRevenue: profitAgg?.costedRevenue ?? 0,
          uncostedLines: profitAgg?.uncostedLines ?? 0,
        },
        hourlySparkline,
        topItems,
        openShifts,
        receivables: {
          total: receivablesAgg?.total ?? 0,
          count: receivablesAgg?.count ?? 0,
        },
        inventoryAlerts: {
          lowStockCount: lowStockCountRow?.cnt ?? 0,
          expiringCount: expiringCountRow?.cnt ?? 0,
          lowStockItems,
          expiringItems,
        },
        pendingOnlineOrders,
        recentOrders,
        whatsappDigestText: formatDigestWhatsAppText(digest),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("GET /api/admin/dashboard error:", error);
    return NextResponse.json({ error: "Failed to fetch admin metrics" }, { status: 500 });
  }
}
