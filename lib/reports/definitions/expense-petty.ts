import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { ReportDefinition } from "../types";
import { ts } from "../sql";

const ACCOUNTS = ["CASH_DRAWER", "UPI", "BANK", "OWNER"] as const;
const EXPENSE_TYPES = ["EXPENSE", "PETTY_PAYOUT"] as const;

const emptyUndef = (v: unknown) => (v === "" ? undefined : v);

export const expensePettySchema = z.object({
  type: z.preprocess(emptyUndef, z.enum(EXPENSE_TYPES).optional()),
  account: z.preprocess(emptyUndef, z.enum(ACCOUNTS).optional()),
});

export type ExpensePettyParams = z.infer<typeof expensePettySchema>;

/**
 * P4-10: Expense and petty payout report by category.
 */
export const expensePetty: ReportDefinition<ExpensePettyParams> = {
  id: "expense-petty",
  title: "Expenses & petty payouts",
  description: "Expenses and petty cash payouts grouped by category.",
  group: "Money",
  paramsSchema: expensePettySchema,
  filters: [
    {
      key: "type",
      label: "Type",
      type: "select",
      options: [
        { value: "", label: "Expenses + Petty" },
        { value: "EXPENSE", label: "Expenses only" },
        { value: "PETTY_PAYOUT", label: "Petty payouts only" },
      ],
    },
    {
      key: "account",
      label: "Account",
      type: "select",
      options: [
        { value: "", label: "All accounts" },
        { value: "CASH_DRAWER", label: "Cash drawer" },
        { value: "UPI", label: "UPI" },
        { value: "BANK", label: "Bank" },
        { value: "OWNER", label: "Owner" },
      ],
    },
  ],
  columns: [
    { key: "category", label: "Category", type: "text" },
    { key: "entries", label: "Entries", type: "int", total: "sum" },
    { key: "expenseAmount", label: "Expenses", type: "money", total: "sum" },
    { key: "pettyAmount", label: "Petty payouts", type: "money", total: "sum" },
    { key: "total", label: "Total", type: "money", total: "sum" },
  ],
  async run(db, p) {
    const typeFilter = p.type
      ? Prisma.sql`AND c.type = ${p.type}::"CashbookEntryType"`
      : Prisma.sql`AND c.type IN ('EXPENSE', 'PETTY_PAYOUT')`;
    const acctFilter = p.account
      ? Prisma.sql`AND c.account = ${p.account}::"CashbookAccount"`
      : Prisma.empty;

    return db.$queryRaw<any[]>(Prisma.sql`
      SELECT
        COALESCE(NULLIF(TRIM(c.category), ''), 'uncategorized') AS category,
        COUNT(*)::int AS entries,
        COALESCE(SUM(CASE WHEN c.direction = 'OUT' THEN c.amount ELSE -c.amount END) FILTER (WHERE c.type = 'EXPENSE'), 0)::float8 AS "expenseAmount",
        COALESCE(SUM(CASE WHEN c.direction = 'OUT' THEN c.amount ELSE -c.amount END) FILTER (WHERE c.type = 'PETTY_PAYOUT'), 0)::float8 AS "pettyAmount",
        COALESCE(SUM(CASE WHEN c.direction = 'OUT' THEN c.amount ELSE -c.amount END), 0)::float8 AS total
      FROM "CashbookEntry" c
      WHERE c."storeId" = 'main'
        AND c."createdAt" >= ${ts(p.start)}
        AND c."createdAt" < ${ts(p.endExclusive)}
        ${typeFilter}
        ${acctFilter}
      GROUP BY 1
      ORDER BY total DESC, category ASC
    `);
  },
};
