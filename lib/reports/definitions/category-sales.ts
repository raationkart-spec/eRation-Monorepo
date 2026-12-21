import { Prisma } from "@prisma/client";
import type { ReportDefinition } from "../types";
import { channelFilter, ts } from "../sql";
import { channelFilterDef, channelSchema, type ChannelParams } from "./common";

/** P4-3: category-wise sales. Items whose product was deleted fall under "Uncategorised". */
export const categorySales: ReportDefinition<ChannelParams> = {
  id: "category-sales",
  title: "Category-wise sales",
  description: "Quantity, revenue and share of sales per category.",
  group: "Sales",
  paramsSchema: channelSchema,
  filters: [channelFilterDef],
  columns: [
    { key: "category", label: "Category", type: "text" },
    { key: "items", label: "Distinct items", type: "int" },
    { key: "qty", label: "Units sold", type: "int", total: "sum" },
    { key: "bills", label: "Bills", type: "int" },
    { key: "revenue", label: "Revenue", type: "money", total: "sum" },
    { key: "share", label: "Share", type: "pct", total: "sum" },
  ],
  async run(db, p) {
    const rows = await db.$queryRaw<any[]>(Prisma.sql`
      SELECT COALESCE(c.name, 'Uncategorised') AS category,
        COUNT(DISTINCT COALESCE(oi."productId", oi.name))::int AS items,
        COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN oi.quantity ELSE -oi.quantity END), 0)::float8 AS qty,
        (COUNT(DISTINCT oi."orderId") FILTER (WHERE o.type = 'SALE'))::int AS bills,
        COALESCE(SUM(
          (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END)
          * COALESCE(oi."netAtSale", oi.subtotal - oi.discount - oi."billDiscount")
        ), 0)::float8 AS revenue
      FROM "OrderItem" oi
      JOIN "Order" o ON o.id = oi."orderId"
      LEFT JOIN "Product" pr ON pr.id = oi."productId"
      LEFT JOIN "Category" c ON c.slug = pr."categorySlug"
      WHERE o."createdAt" >= ${ts(p.start)} AND o."createdAt" < ${ts(p.endExclusive)}
        AND o.status <> 'CANCELLED'
        ${channelFilter(p.channel)}
      GROUP BY 1
      ORDER BY revenue DESC, category`);
    const sum = rows.reduce((s, r) => s + r.revenue, 0);
    return rows.map((r) => ({ ...r, share: sum ? (r.revenue / sum) * 100 : 0 }));
  },
};
