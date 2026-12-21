import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { ReportDefinition } from "../types";
import { istCol, ts } from "../sql";

const VOUCHER_TYPES = [
  "SALE",
  "SALE_RETURN",
  "PURCHASE",
  "PAYMENT",
  "EXPENSE",
  "PETTY_PAYOUT",
] as const;

export const dayBookSchema = z.object({
  voucherType: z.preprocess((v) => (v === "" ? undefined : v), z.enum(VOUCHER_TYPES).optional()),
});

export type DayBookParams = z.infer<typeof dayBookSchema>;

/**
 * P4-1: Day book — all vouchers of each day in time order:
 * sales (invoiceNumber), returns, purchases, party payments in/out, expenses, petty payouts.
 */
export const dayBook: ReportDefinition<DayBookParams> = {
  id: "day-book",
  title: "Day book",
  description: "All vouchers in time order: sales, returns, purchases, party payments, expenses and petty payouts.",
  group: "Sales",
  paramsSchema: dayBookSchema,
  filters: [
    {
      key: "voucherType",
      label: "Voucher type",
      type: "select",
      options: [
        { value: "", label: "All vouchers" },
        { value: "SALE", label: "Sales" },
        { value: "SALE_RETURN", label: "Sale returns" },
        { value: "PURCHASE", label: "Purchases" },
        { value: "PAYMENT", label: "Party payments" },
        { value: "EXPENSE", label: "Expenses" },
        { value: "PETTY_PAYOUT", label: "Petty payouts" },
      ],
    },
  ],
  columns: [
    { key: "date", label: "Date & time (IST)", type: "date" },
    { key: "voucherType", label: "Voucher type", type: "text" },
    { key: "voucherNo", label: "Voucher / Bill #", type: "text" },
    { key: "party", label: "Party / Paid to", type: "text" },
    { key: "mode", label: "Mode / Account", type: "text" },
    { key: "inAmount", label: "In / Debit (₹)", type: "money", total: "sum" },
    { key: "outAmount", label: "Out / Credit (₹)", type: "money", total: "sum" },
    { key: "note", label: "Note", type: "text" },
  ],
  async run(db, p) {
    const typeFilter = p.voucherType
      ? Prisma.sql`WHERE "kind" = ${p.voucherType}`
      : Prisma.empty;

    return db.$queryRaw<any[]>(Prisma.sql`
      WITH vouchers AS (
        -- Sales
        SELECT
          o."createdAt" AS ts,
          'SALE'::text AS kind,
          'Sale'::text AS "voucherType",
          COALESCE(o."invoiceNumber", o."orderNumber") AS "voucherNo",
          o."customerName" AS party,
          o."paymentMethod"::text AS mode,
          o.total::float8 AS "inAmount",
          0::float8 AS "outAmount",
          COALESCE(o.notes, '') AS note
        FROM "Order" o
        WHERE o."createdAt" >= ${ts(p.start)} AND o."createdAt" < ${ts(p.endExclusive)}
          AND o.status <> 'CANCELLED'
          AND o.type = 'SALE'

        UNION ALL

        -- Sale returns
        SELECT
          o."createdAt" AS ts,
          'SALE_RETURN'::text AS kind,
          'Sale Return'::text AS "voucherType",
          COALESCE(o."invoiceNumber", o."orderNumber") AS "voucherNo",
          o."customerName" AS party,
          o."paymentMethod"::text AS mode,
          0::float8 AS "inAmount",
          o.total::float8 AS "outAmount",
          COALESCE(o.notes, '') AS note
        FROM "Order" o
        WHERE o."createdAt" >= ${ts(p.start)} AND o."createdAt" < ${ts(p.endExclusive)}
          AND o.status <> 'CANCELLED'
          AND o.type = 'SALE_RETURN'

        UNION ALL

        -- Purchases
        SELECT
          pu."createdAt" AS ts,
          'PURCHASE'::text AS kind,
          'Purchase'::text AS "voucherType",
          COALESCE(pu."docNumber", pu."billNo") AS "voucherNo",
          pa.name AS party,
          'SUPPLIER'::text AS mode,
          0::float8 AS "inAmount",
          pu.total::float8 AS "outAmount",
          CONCAT('Bill ', pu."billNo") AS note
        FROM "Purchase" pu
        JOIN "Party" pa ON pa.id = pu."supplierId"
        WHERE pu."createdAt" >= ${ts(p.start)} AND pu."createdAt" < ${ts(p.endExclusive)}
          AND pu.status = 'POSTED'

        UNION ALL

        -- Party payments in/out
        SELECT
          ple."createdAt" AS ts,
          'PAYMENT'::text AS kind,
          CASE WHEN ple.type = 'PAYMENT_IN' THEN 'Payment In' ELSE 'Payment Out' END AS "voucherType",
          COALESCE(ple."refId", ple.id) AS "voucherNo",
          pa.name AS party,
          COALESCE(ple."refType", 'KHATA') AS mode,
          ple.credit::float8 AS "inAmount",
          ple.debit::float8 AS "outAmount",
          COALESCE(ple.note, '') AS note
        FROM "PartyLedgerEntry" ple
        JOIN "Party" pa ON pa.id = ple."partyId"
        WHERE ple."createdAt" >= ${ts(p.start)} AND ple."createdAt" < ${ts(p.endExclusive)}
          AND ple.type IN ('PAYMENT_IN', 'PAYMENT_OUT')

        UNION ALL

        -- Expenses and petty payouts (respect direction so reversals show as In)
        SELECT
          c."createdAt" AS ts,
          c.type::text AS kind,
          CASE
            WHEN c.type = 'EXPENSE' AND c.direction = 'IN' THEN 'Expense Reversal'
            WHEN c.type = 'EXPENSE' THEN 'Expense'
            WHEN c.direction = 'IN' THEN 'Petty Payout Reversal'
            ELSE 'Petty Payout'
          END AS "voucherType",
          COALESCE(c."refId", c.id) AS "voucherNo",
          COALESCE(c."paidTo", c.category, '') AS party,
          c.account::text AS mode,
          CASE WHEN c.direction = 'IN' THEN c.amount ELSE 0 END::float8 AS "inAmount",
          CASE WHEN c.direction = 'OUT' THEN c.amount ELSE 0 END::float8 AS "outAmount",
          COALESCE(c.note, c.category, '') AS note
        FROM "CashbookEntry" c
        WHERE c."createdAt" >= ${ts(p.start)} AND c."createdAt" < ${ts(p.endExclusive)}
          AND c."storeId" = 'main'
          AND c.type IN ('EXPENSE', 'PETTY_PAYOUT')
      )
      SELECT
        to_char(${istCol('ts')}, 'YYYY-MM-DD HH24:MI') AS date,
        "voucherType",
        "voucherNo",
        party,
        mode,
        "inAmount",
        "outAmount",
        note
      FROM vouchers
      ${typeFilter}
      ORDER BY ts ASC, "voucherNo" ASC
      LIMIT 5000
    `);
  },
};
