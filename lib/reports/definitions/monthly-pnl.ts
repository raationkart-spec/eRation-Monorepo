import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { ReportDefinition, ReportRow } from "../types";
import { istCol, ts } from "../sql";

/**
 * P4-10: Monthly Profit & Loss (P&L).
 * P&L = net sales - COGS (SUM costAtSale * qtyMilli / 1000, flagging lines with no cost) - expenses.
 */
export const monthlyPnl: ReportDefinition<Record<string, never>> = {
  id: "monthly-pnl",
  title: "Monthly P&L",
  description: "Net sales minus COGS (from costAtSale) minus expenses & petty payouts, by month.",
  group: "Money",
  paramsSchema: z.object({}),
  columns: [
    { key: "month", label: "Month (IST)", type: "date" },
    { key: "bills", label: "Bills", type: "int", total: "sum" },
    { key: "netSales", label: "Net sales", type: "money", total: "sum" },
    { key: "cogs", label: "COGS", type: "money", total: "sum" },
    { key: "grossProfit", label: "Gross profit", type: "money", total: "sum" },
    { key: "expenses", label: "Expenses & petty", type: "money", total: "sum" },
    { key: "netProfit", label: "Net profit", type: "money", total: "sum" },
    {
      key: "margin",
      label: "Net margin",
      type: "pct",
      total: (rows) => {
        const sales = rows.reduce((s, r) => s + (Number(r.netSales) || 0), 0);
        const profit = rows.reduce((s, r) => s + (Number(r.netProfit) || 0), 0);
        return sales > 0 ? (profit / sales) * 100 : 0;
      },
    },
    { key: "uncostedFlag", label: "Cost coverage", type: "text" },
  ],
  async run(db, p) {
    const [salesRows, cogsRows, expenseRows] = await Promise.all([
      db.$queryRaw<{ month: string; bills: number; netSales: number }[]>(Prisma.sql`
        SELECT
          to_char(${istCol('o."createdAt"')}, 'YYYY-MM') AS month,
          (COUNT(*) FILTER (WHERE o.type = 'SALE'))::int AS bills,
          COALESCE(SUM(
            CASE WHEN o.type = 'SALE'
              THEN (o.subtotal - o.discount - o."tokenDiscount" - o."billDiscount")
              ELSE -(o.subtotal - o.discount - o."tokenDiscount" - o."billDiscount")
            END
          ), 0)::float8 AS "netSales"
        FROM "Order" o
        WHERE o."createdAt" >= ${ts(p.start)} AND o."createdAt" < ${ts(p.endExclusive)}
          AND o.status <> 'CANCELLED'
        GROUP BY 1
      `),
      db.$queryRaw<{ month: string; cogs: number; uncostedLines: number }[]>(Prisma.sql`
        SELECT
          to_char(${istCol('o."createdAt"')}, 'YYYY-MM') AS month,
          COALESCE(SUM(
            CASE WHEN oi."costAtSale" IS NOT NULL THEN
              (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END) * ROUND(oi."costAtSale"::numeric * oi."qtyMilli" / 1000)
            ELSE 0 END
          ), 0)::float8 AS cogs,
          (COUNT(*) FILTER (WHERE oi."costAtSale" IS NULL))::int AS "uncostedLines"
        FROM "OrderItem" oi
        JOIN "Order" o ON o.id = oi."orderId"
        WHERE o."createdAt" >= ${ts(p.start)} AND o."createdAt" < ${ts(p.endExclusive)}
          AND o.status <> 'CANCELLED'
        GROUP BY 1
      `),
      db.$queryRaw<{ month: string; expenses: number }[]>(Prisma.sql`
        SELECT
          to_char(${istCol('c."createdAt"')}, 'YYYY-MM') AS month,
          COALESCE(SUM(c.amount), 0)::float8 AS expenses
        FROM "CashbookEntry" c
        WHERE c."storeId" = 'main'
          AND c.direction = 'OUT'
          AND c.type IN ('EXPENSE', 'PETTY_PAYOUT')
          AND c."createdAt" >= ${ts(p.start)} AND c."createdAt" < ${ts(p.endExclusive)}
        GROUP BY 1
      `),
    ]);

    const months = new Set<string>([
      ...salesRows.map((r) => r.month),
      ...cogsRows.map((r) => r.month),
      ...expenseRows.map((r) => r.month),
    ]);

    const salesMap = new Map(salesRows.map((r) => [r.month, r]));
    const cogsMap = new Map(cogsRows.map((r) => [r.month, r]));
    const expMap = new Map(expenseRows.map((r) => [r.month, r]));

    const rows: ReportRow[] = [];
    for (const month of Array.from(months).sort()) {
      const s = salesMap.get(month);
      const c = cogsMap.get(month);
      const e = expMap.get(month);
      const netSales = s?.netSales ?? 0;
      const cogs = c?.cogs ?? 0;
      const expenses = e?.expenses ?? 0;
      const grossProfit = netSales - cogs;
      const netProfit = grossProfit - expenses;
      const uncostedLines = c?.uncostedLines ?? 0;

      rows.push({
        month,
        bills: s?.bills ?? 0,
        netSales,
        cogs,
        grossProfit,
        expenses,
        netProfit,
        margin: netSales > 0 ? (netProfit / netSales) * 100 : 0,
        uncostedLines,
        uncostedFlag: uncostedLines > 0 ? `${uncostedLines} line(s) missing cost` : "Complete",
      });
    }

    return rows;
  },
};
