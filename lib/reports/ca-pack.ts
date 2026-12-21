import { Prisma } from "@prisma/client";
import * as XLSX from "xlsx";
import { istRangeBounds } from "./ist";
import { istCol, ts } from "./sql";
import type { ReportDb } from "./types";

const MONTH_RE = /^(\d{4})-(\d{2})$/;
const MONEY_FMT = "[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00";

export function parseMonthBounds(month: string): { from: string; to: string; start: Date; endExclusive: Date } {
  const m = MONTH_RE.exec(month);
  if (!m) throw new Error("Invalid month; use YYYY-MM");
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) throw new Error("Invalid month; use YYYY-MM");
  const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const from = `${m[1]}-${m[2]}-01`;
  const to = `${m[1]}-${m[2]}-${String(lastDay).padStart(2, "0")}`;
  const { start, endExclusive } = istRangeBounds(from, to);
  return { from, to, start, endExclusive };
}

function appendFormattedSheet(
  wb: XLSX.WorkBook,
  name: string,
  headers: string[],
  rows: (string | number | null)[][],
  moneyCols: number[]
) {
  const aoa = [headers, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  for (let r = 1; r < aoa.length; r++) {
    for (const c of moneyCols) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell && cell.t === "n") cell.z = MONEY_FMT;
    }
  }
  ws["!freeze"] = { xSplit: 0, ySplit: 1 };
  ws["!cols"] = headers.map((h, ci) => {
    const maxLen = Math.max(h.length, ...rows.slice(0, 200).map((r) => String(r[ci] ?? "").length));
    return { wch: Math.min(Math.max(maxLen + 2, 12), 42) };
  });
  XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
}

export async function buildCaPackWorkbook(db: ReportDb, month: string): Promise<Buffer> {
  const { from, to, start, endExclusive } = parseMonthBounds(month);

  const [sales, returns, purchases, expenses, cashSummary] = await Promise.all([
    db.$queryRaw<any[]>(Prisma.sql`
      SELECT
        COALESCE(o."invoiceNumber", o."orderNumber") AS "billNo",
        to_char(${istCol('o."createdAt"')}, 'YYYY-MM-DD HH24:MI') AS date,
        o."customerName" AS customer,
        o."customerPhone" AS phone,
        o.total::float8 AS total,
        COALESCE(
          (SELECT STRING_AGG(CONCAT(pay.method::text, ': ', ROUND(pay.amount / 100.0, 2)), ', ' ORDER BY pay."paidAt")
           FROM "Payment" pay WHERE pay."orderId" = o.id AND pay.status = 'COLLECTED'),
          o."paymentMethod"::text
        ) AS "paymentModes"
      FROM "Order" o
      WHERE o."createdAt" >= ${ts(start)} AND o."createdAt" < ${ts(endExclusive)}
        AND o.status <> 'CANCELLED'
        AND o.type = 'SALE'
      ORDER BY o."createdAt" ASC
    `),
    db.$queryRaw<any[]>(Prisma.sql`
      SELECT
        COALESCE(o."invoiceNumber", o."orderNumber") AS "returnNo",
        to_char(${istCol('o."createdAt"')}, 'YYYY-MM-DD HH24:MI') AS date,
        COALESCE(orig."invoiceNumber", orig."orderNumber", '') AS "originalBill",
        o."customerName" AS customer,
        o."customerPhone" AS phone,
        o.total::float8 AS total,
        o."paymentMethod"::text AS "paymentMode",
        COALESCE(o.notes, '') AS notes
      FROM "Order" o
      LEFT JOIN "Order" orig ON orig.id = o."originalOrderId"
      WHERE o."createdAt" >= ${ts(start)} AND o."createdAt" < ${ts(endExclusive)}
        AND o.status <> 'CANCELLED'
        AND o.type = 'SALE_RETURN'
      ORDER BY o."createdAt" ASC
    `),
    db.$queryRaw<any[]>(Prisma.sql`
      SELECT
        pa.name AS supplier,
        pu."billNo" AS "billNo",
        to_char(pu."billDate", 'YYYY-MM-DD') AS date,
        pu.total::float8 AS total,
        COALESCE(MAX(cb."attachmentUrl"), '') AS "billPhotoUrl"
      FROM "Purchase" pu
      JOIN "Party" pa ON pa.id = pu."supplierId"
      LEFT JOIN "CashbookEntry" cb ON cb."refType" = 'PURCHASE' AND cb."refId" = pu.id
      WHERE pu.status = 'POSTED'
        AND pu."billDate" >= ${from}::date
        AND pu."billDate" <= ${to}::date
      GROUP BY pu.id, pa.name, pu."billNo", pu."billDate", pu.total
      ORDER BY pu."billDate" ASC, pu."createdAt" ASC
    `),
    db.$queryRaw<any[]>(Prisma.sql`
      SELECT
        to_char(${istCol('c."createdAt"')}, 'YYYY-MM-DD HH24:MI') AS date,
        c.type::text AS type,
        COALESCE(c.category, '') AS category,
        COALESCE(c."paidTo", '') AS "paidTo",
        c.account::text AS account,
        c.amount::float8 AS amount,
        COALESCE(c.note, '') AS note,
        COALESCE(c."attachmentUrl", '') AS "attachmentUrl"
      FROM "CashbookEntry" c
      WHERE c."storeId" = 'main'
        AND c.direction = 'OUT'
        AND c.type IN ('EXPENSE', 'PETTY_PAYOUT')
        AND c."createdAt" >= ${ts(start)} AND c."createdAt" < ${ts(endExclusive)}
      ORDER BY c."createdAt" ASC
    `),
    db.$queryRaw<any[]>(Prisma.sql`
      SELECT
        c.account::text AS account,
        COALESCE(SUM(CASE WHEN c."createdAt" < ${ts(start)} THEN (CASE WHEN c.direction = 'IN' THEN c.amount ELSE -c.amount END) ELSE 0 END), 0)::float8 AS opening,
        COALESCE(SUM(CASE WHEN c."createdAt" >= ${ts(start)} AND c.direction = 'IN' THEN c.amount ELSE 0 END), 0)::float8 AS inflows,
        COALESCE(SUM(CASE WHEN c."createdAt" >= ${ts(start)} AND c.direction = 'OUT' THEN c.amount ELSE 0 END), 0)::float8 AS outflows,
        COALESCE(SUM(CASE WHEN c.direction = 'IN' THEN c.amount ELSE -c.amount END), 0)::float8 AS closing
      FROM "CashbookEntry" c
      WHERE c."storeId" = 'main'
        AND c."createdAt" < ${ts(endExclusive)}
      GROUP BY c.account
      ORDER BY c.account
    `),
  ]);

  const wb = XLSX.utils.book_new();

  appendFormattedSheet(
    wb,
    "Sales register",
    ["Bill No", "Date (IST)", "Customer", "Phone", "Total (₹)", "Payment Modes"],
    sales.map((r) => [r.billNo, r.date, r.customer, r.phone, r.total / 100, r.paymentModes]),
    [4]
  );

  appendFormattedSheet(
    wb,
    "Returns register",
    ["Return No", "Date (IST)", "Original Bill", "Customer", "Phone", "Total (₹)", "Payment Mode", "Notes"],
    returns.map((r) => [r.returnNo, r.date, r.originalBill, r.customer, r.phone, r.total / 100, r.paymentMode, r.notes]),
    [5]
  );

  appendFormattedSheet(
    wb,
    "Purchase register",
    ["Supplier", "Bill No", "Bill Date", "Total (₹)", "Bill Photo URL"],
    purchases.map((r) => [r.supplier, r.billNo, r.date, r.total / 100, r.billPhotoUrl]),
    [3]
  );

  appendFormattedSheet(
    wb,
    "Expense register",
    ["Date (IST)", "Type", "Category", "Paid To", "Account", "Amount (₹)", "Note", "Bill Photo URL"],
    expenses.map((r) => [r.date, r.type, r.category, r.paidTo, r.account, r.amount / 100, r.note, r.attachmentUrl]),
    [5]
  );

  const totalRow = cashSummary.reduce(
    (acc, r) => ({
      opening: acc.opening + r.opening,
      inflows: acc.inflows + r.inflows,
      outflows: acc.outflows + r.outflows,
      closing: acc.closing + r.closing,
    }),
    { opening: 0, inflows: 0, outflows: 0, closing: 0 }
  );

  appendFormattedSheet(
    wb,
    "Cash book summary",
    ["Account", "Opening Balance (₹)", "Total Inflows (₹)", "Total Outflows (₹)", "Closing Balance (₹)"],
    [
      ...cashSummary.map((r) => [r.account, r.opening / 100, r.inflows / 100, r.outflows / 100, r.closing / 100]),
      ["COMBINED", totalRow.opening / 100, totalRow.inflows / 100, totalRow.outflows / 100, totalRow.closing / 100],
    ],
    [1, 2, 3, 4]
  );

  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
