import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { ReportDefinition } from "../types";
import { istCol, ts } from "../sql";

const ACCOUNTS = ["CASH_DRAWER", "UPI", "BANK", "OWNER"] as const;
const ENTRY_TYPES = [
  "SALE",
  "SALE_REFUND",
  "PETTY_PAYOUT",
  "EXPENSE",
  "PURCHASE_PAYMENT",
  "SUPPLIER_PAYMENT",
  "KHATA_COLLECTION",
  "RIDER_COD_DEPOSIT",
  "CASH_IN",
  "OWNER_WITHDRAWAL",
  "BANK_DEPOSIT",
  "OPENING",
  "ADJUSTMENT",
] as const;

const emptyUndef = (v: unknown) => (v === "" ? undefined : v);

export const cashBookSchema = z.object({
  account: z.preprocess(emptyUndef, z.enum(ACCOUNTS).optional()),
  type: z.preprocess(emptyUndef, z.enum(ENTRY_TYPES).optional()),
  category: z.preprocess(emptyUndef, z.string().trim().min(1).max(80).optional()),
  cashierId: z.preprocess(emptyUndef, z.string().trim().min(1).max(80).optional()),
});

export type CashBookParams = z.infer<typeof cashBookSchema>;

/**
 * P4-0: Cash book with running balance (SQL window function) and opening balance row.
 */
export const cashBook: ReportDefinition<CashBookParams> = {
  id: "cash-book",
  title: "Cash book",
  description: "Every rupee in or out across Drawer, UPI, Bank and Owner accounts with running balance.",
  group: "Money",
  paramsSchema: cashBookSchema,
  filters: [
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
    {
      key: "type",
      label: "Type",
      type: "select",
      options: [
        { value: "", label: "All types" },
        ...ENTRY_TYPES.map((t) => ({ value: t, label: t.replace(/_/g, " ") })),
      ],
    },
    {
      key: "category",
      label: "Category",
      type: "text",
      placeholder: "Category (e.g. tea)",
    },
    {
      key: "cashierId",
      label: "Cashier",
      type: "select",
      options: [{ value: "", label: "All cashiers" }],
    },
  ],
  columns: [
    { key: "date", label: "Date & time (IST)", type: "date" },
    { key: "account", label: "Account", type: "text" },
    { key: "type", label: "Type", type: "text" },
    { key: "category", label: "Category", type: "text" },
    { key: "paidTo", label: "Paid to / From", type: "text" },
    { key: "cashier", label: "Cashier", type: "text" },
    { key: "note", label: "Note", type: "text" },
    { key: "inAmount", label: "In (₹)", type: "money", total: "sum" },
    { key: "outAmount", label: "Out (₹)", type: "money", total: "sum" },
    { key: "balance", label: "Running balance", type: "money" },
  ],
  async run(db, p) {
    const accountFilter = p.account
      ? Prisma.sql`AND c.account = ${p.account}::"CashbookAccount"`
      : Prisma.empty;
    const typeFilter = p.type
      ? Prisma.sql`AND c.type = ${p.type}::"CashbookEntryType"`
      : Prisma.empty;
    const categoryFilter = p.category
      ? Prisma.sql`AND LOWER(COALESCE(c.category, '')) = LOWER(${p.category})`
      : Prisma.empty;
    const cashierFilter = p.cashierId
      ? Prisma.sql`AND c."actorId" = ${p.cashierId}`
      : Prisma.empty;

    const hasSubFilter = Boolean(p.type || p.category || p.cashierId);

    let openingBal = 0;
    if (!hasSubFilter) {
      const [op] = await db.$queryRaw<{ bal: number }[]>(Prisma.sql`
        SELECT COALESCE(SUM(CASE WHEN c.direction = 'IN' THEN c.amount ELSE -c.amount END), 0)::float8 AS bal
        FROM "CashbookEntry" c
        WHERE c."storeId" = 'main'
          AND c."createdAt" < ${ts(p.start)}
          ${accountFilter}
      `);
      openingBal = op?.bal ?? 0;
    }

    const entries = await db.$queryRaw<any[]>(Prisma.sql`
      WITH filtered AS (
        SELECT
          c.id,
          to_char(${istCol('c."createdAt"')}, 'YYYY-MM-DD HH24:MI') AS date,
          c.account::text AS account,
          c.type::text AS type,
          COALESCE(c.category, '') AS category,
          COALESCE(c."paidTo", '') AS "paidTo",
          COALESCE(u.name, u.email, '') AS cashier,
          COALESCE(c.note, '') AS note,
          CASE WHEN c.direction = 'IN' THEN c.amount ELSE 0 END::float8 AS "inAmount",
          CASE WHEN c.direction = 'OUT' THEN c.amount ELSE 0 END::float8 AS "outAmount",
          CASE WHEN c.direction = 'IN' THEN c.amount ELSE -c.amount END::float8 AS signed,
          c."createdAt"
        FROM "CashbookEntry" c
        LEFT JOIN "User" u ON u.id = c."actorId"
        WHERE c."storeId" = 'main'
          AND c."createdAt" >= ${ts(p.start)}
          AND c."createdAt" < ${ts(p.endExclusive)}
          ${accountFilter}
          ${typeFilter}
          ${categoryFilter}
          ${cashierFilter}
      )
      SELECT
        date, account, type, category, "paidTo", cashier, note,
        "inAmount", "outAmount",
        (${openingBal}::float8 + SUM(signed) OVER (ORDER BY "createdAt" ASC, id ASC))::float8 AS balance
      FROM filtered
      ORDER BY "createdAt" ASC, id ASC
      LIMIT 5000
    `);

    if (hasSubFilter) {
      return entries;
    }

    return [
      {
        date: p.from,
        account: p.account ?? "ALL",
        type: "OPENING",
        category: "",
        paidTo: "",
        cashier: "",
        note: "Opening balance",
        inAmount: null,
        outAmount: null,
        balance: openingBal,
      },
      ...entries,
    ];
  },
};
