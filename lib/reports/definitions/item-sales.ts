import { Prisma } from "@prisma/client";
import type { ReportDefinition } from "../types";
import { channelFilter, ts } from "../sql";
import { channelFilterDef, channelSchema, type ChannelParams } from "./common";

/**
 * P4-2-lite: item-wise sales.
 * TODO(P1-1): add cost / gross profit / margin % columns once OrderItem.costAtSale exists.
 */
export const itemSales: ReportDefinition<ChannelParams> = {
  id: "item-sales",
  title: "Item-wise sales",
  description: "Quantity sold, revenue and number of bills per item, best sellers first.",
  group: "Sales",
  paramsSchema: channelSchema,
  filters: [channelFilterDef],
  columns: [
    { key: "item", label: "Item", type: "text" },
    { key: "unit", label: "Unit", type: "text" },
    { key: "qty", label: "Qty sold", type: "int", total: "sum" },
    { key: "bills", label: "Bills", type: "int" },
    { key: "revenue", label: "Revenue", type: "money", total: "sum" },
  ],
  async run(db, p) {
    return db.$queryRaw<any[]>(Prisma.sql`
      SELECT MAX(oi.name) AS item, MAX(oi.unit) AS unit,
        COALESCE(SUM(oi.quantity), 0)::float8 AS qty,
        COUNT(DISTINCT oi."orderId")::int AS bills,
        COALESCE(SUM(oi.subtotal), 0)::float8 AS revenue
      FROM "OrderItem" oi
      JOIN "Order" o ON o.id = oi."orderId"
      WHERE o."createdAt" >= ${ts(p.start)} AND o."createdAt" < ${ts(p.endExclusive)}
        AND o.status <> 'CANCELLED'
        ${channelFilter(p.channel)}
      GROUP BY COALESCE(oi."productId", oi.name)
      ORDER BY revenue DESC, item
      LIMIT 5000`);
  },
};
