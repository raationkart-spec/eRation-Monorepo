import { Prisma } from "@prisma/client";
import type { ReportDefinition } from "../types";
import { channelFilter, ts } from "../sql";
import { channelFilterDef, channelSchema, type ChannelParams } from "./common";

/**
 * P4-2: item-wise sales and gross profit.
 * Quantity is summed in milli-units (loose items show "1.250 kg").
 * Cost uses OrderItem.costAtSale (paise per base unit, snapshot of avgCost at sale time);
 * lines sold before cost tracking have no cost and are excluded from cost/profit.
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
    { key: "qty", label: "Qty sold", type: "qty" },
    { key: "bills", label: "Bills", type: "int" },
    { key: "returns", label: "Returns", type: "int" },
    { key: "revenue", label: "Revenue", type: "money", total: "sum" },
    { key: "cost", label: "Cost", type: "money", total: "sum" },
    { key: "profit", label: "Gross profit", type: "money", total: "sum" },
    {
      key: "margin",
      label: "Margin",
      type: "pct",
      total: (rows) => {
        const rev = rows.reduce((a, r) => a + (r.cost === null ? 0 : Number(r.costedRevenue) || 0), 0);
        const prof = rows.reduce((a, r) => a + (Number(r.profit) || 0), 0);
        return rev > 0 ? (prof / rev) * 100 : 0;
      },
    },
  ],
  async run(db, p) {
    return db.$queryRaw<any[]>(Prisma.sql`
      SELECT MAX(oi.name) AS item, MAX(oi.unit) AS unit,
        COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN oi."qtyMilli" ELSE -oi."qtyMilli" END), 0)::float8 AS qty,
        LOWER(MAX(p.uom::text)) AS "qtyUom",
        (COUNT(DISTINCT oi."orderId") FILTER (WHERE o.type = 'SALE'))::int AS bills,
        (COUNT(DISTINCT oi."orderId") FILTER (WHERE o.type = 'SALE_RETURN'))::int AS returns,
        COALESCE(SUM(
          (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END)
          * COALESCE(oi."netAtSale", oi.subtotal - oi.discount - oi."billDiscount")
        ), 0)::float8 AS revenue,
        ROUND(SUM(
          (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END)
          * oi."costAtSale"::numeric * oi."qtyMilli" / 1000
        ))::float8 AS cost,
        SUM(
          (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END)
          * COALESCE(oi."netAtSale", oi.subtotal - oi.discount - oi."billDiscount")
        ) FILTER (WHERE oi."costAtSale" IS NOT NULL)::float8 AS "costedRevenue",
        (SUM(
          (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END)
          * COALESCE(oi."netAtSale", oi.subtotal - oi.discount - oi."billDiscount")
        ) FILTER (WHERE oi."costAtSale" IS NOT NULL)
          - ROUND(SUM(
            (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END)
            * oi."costAtSale"::numeric * oi."qtyMilli" / 1000
          )))::float8 AS profit,
        CASE WHEN SUM(
          (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END)
          * COALESCE(oi."netAtSale", oi.subtotal - oi.discount - oi."billDiscount")
        ) FILTER (WHERE oi."costAtSale" IS NOT NULL) > 0 THEN
          ((SUM(
            (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END)
            * COALESCE(oi."netAtSale", oi.subtotal - oi.discount - oi."billDiscount")
          ) FILTER (WHERE oi."costAtSale" IS NOT NULL)
            - SUM(
              (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END)
              * oi."costAtSale"::numeric * oi."qtyMilli" / 1000
            )) * 100.0
            / SUM(
              (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END)
              * COALESCE(oi."netAtSale", oi.subtotal - oi.discount - oi."billDiscount")
            ) FILTER (WHERE oi."costAtSale" IS NOT NULL))::float8
        END AS margin
      FROM "OrderItem" oi
      JOIN "Order" o ON o.id = oi."orderId"
      LEFT JOIN "Product" p ON p.id = oi."productId"
      WHERE o."createdAt" >= ${ts(p.start)} AND o."createdAt" < ${ts(p.endExclusive)}
        AND o.status <> 'CANCELLED'
        ${channelFilter(p.channel)}
      GROUP BY COALESCE(oi."productId", oi.name)
      ORDER BY revenue DESC, item
      LIMIT 5000`);
  },
};
