import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { ReportDefinition } from "../types";

export const negativeStockSchema = z.object({
  category: z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().min(1).max(120).optional()),
});

export type NegativeStockParams = z.infer<typeof negativeStockSchema>;

/**
 * Negative stock report: lists active items currently below zero stock
 * along with the most recent flagged sale (offline or allowNegativeStock).
 */
export const negativeStock: ReportDefinition<NegativeStockParams> = {
  id: "negative-stock",
  title: "Negative stock & offline shortages",
  description: "Items with negative on-hand stock from offline POS sales or negative-stock overrides.",
  group: "Stock",
  paramsSchema: negativeStockSchema,
  filters: [
    {
      key: "category",
      label: "Category",
      type: "select",
      options: [{ value: "", label: "All categories" }],
    },
  ],
  columns: [
    { key: "name", label: "Item", type: "text" },
    { key: "category", label: "Category", type: "text" },
    { key: "qty", label: "Stock qty", type: "qty" },
    { key: "lastInvoice", label: "Last flagged bill", type: "text" },
    { key: "offlineCount", label: "Offline flagged bills", type: "int" },
  ],
  async run(db, p) {
    const catCond = p.category
      ? Prisma.sql`AND prod."categorySlug" = ${p.category}`
      : Prisma.empty;

    return db.$queryRaw<any[]>(Prisma.sql`
      SELECT
        prod.name AS name,
        COALESCE(c.name, prod."categorySlug") AS category,
        prod."stockMilli"::float8 AS qty,
        LOWER(prod.uom::text) AS "qtyUom",
        (
          SELECT o."invoiceNumber"
          FROM "OrderItem" oi
          JOIN "Order" o ON o.id = oi."orderId"
          WHERE oi."productId" = prod.id AND o."hasNegativeStock" = true
          ORDER BY o."createdAt" DESC
          LIMIT 1
        ) AS "lastInvoice",
        (
          SELECT COUNT(DISTINCT o.id)::int
          FROM "OrderItem" oi
          JOIN "Order" o ON o.id = oi."orderId"
          WHERE oi."productId" = prod.id AND o."hasNegativeStock" = true AND o."isOffline" = true
        ) AS "offlineCount"
      FROM "Product" prod
      LEFT JOIN "Category" c ON c.slug = prod."categorySlug"
      WHERE prod."isActive" = true
        AND prod."storeId" = 'main'
        AND prod."stockMilli" < 0
        ${catCond}
      ORDER BY prod."stockMilli" ASC, prod.name ASC
      LIMIT 10000
    `);
  },
};
