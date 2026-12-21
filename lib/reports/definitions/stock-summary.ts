import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { ReportDefinition } from "../types";

const STOCK_FILTERS = ["all", "low", "negative"] as const;

export const stockSummarySchema = z.object({
  stockFilter: z.preprocess((v) => (v === "" ? undefined : v), z.enum(STOCK_FILTERS).optional()),
  category: z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().min(1).max(120).optional()),
});

export type StockSummaryParams = z.infer<typeof stockSummarySchema>;

/**
 * P4-5: Stock summary and valuation.
 * Qty formatted with uom, value at avgCost (falling back to costPrice) and at MRP.
 */
export const stockSummary: ReportDefinition<StockSummaryParams> = {
  id: "stock-summary",
  title: "Stock summary & valuation",
  description: "Current stock per item with value at average cost and MRP; filter low or negative stock.",
  group: "Stock",
  paramsSchema: stockSummarySchema,
  filters: [
    {
      key: "stockFilter",
      label: "Stock level",
      type: "select",
      options: [
        { value: "all", label: "All active items" },
        { value: "low", label: "Low stock only" },
        { value: "negative", label: "Negative stock only" },
      ],
    },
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
    { key: "avgCost", label: "Avg cost / unit", type: "money" },
    { key: "mrp", label: "MRP / unit", type: "money" },
    { key: "avgCostValue", label: "Value @ avg cost", type: "money", total: "sum" },
    { key: "mrpValue", label: "Value @ MRP", type: "money", total: "sum" },
  ],
  async run(db, p) {
    const stockCond =
      p.stockFilter === "low"
        ? Prisma.sql`AND prod."stockMilli" <= prod."lowStockMilli"`
        : p.stockFilter === "negative"
          ? Prisma.sql`AND prod."stockMilli" < 0`
          : Prisma.empty;
    const catCond = p.category
      ? Prisma.sql`AND prod."categorySlug" = ${p.category}`
      : Prisma.empty;

    return db.$queryRaw<any[]>(Prisma.sql`
      SELECT
        prod.name AS name,
        COALESCE(c.name, prod."categorySlug") AS category,
        prod."stockMilli"::float8 AS qty,
        LOWER(prod.uom::text) AS "qtyUom",
        COALESCE(prod."avgCost", prod."costPrice")::float8 AS "avgCost",
        prod.mrp::float8 AS mrp,
        ROUND((prod."stockMilli"::numeric * COALESCE(prod."avgCost", prod."costPrice")) / 1000)::float8 AS "avgCostValue",
        ROUND((prod."stockMilli"::numeric * prod.mrp) / 1000)::float8 AS "mrpValue"
      FROM "Product" prod
      LEFT JOIN "Category" c ON c.slug = prod."categorySlug"
      WHERE prod."isActive" = true
        AND prod."storeId" = 'main'
        ${stockCond}
        ${catCond}
      ORDER BY prod.name ASC
      LIMIT 10000
    `);
  },
};
