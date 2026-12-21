import { Prisma } from "@prisma/client";
import { formatMoneyINR, formatQtyMilli } from "./format";
import { addDays, istDateStr, istRangeBounds } from "./ist";
import { ts } from "./sql";
import type { ReportDb } from "./types";

export interface OwnerDigestData {
  date: string;
  storeName: string;
  sales: number;
  profit: number;
  billsCount: number;
  uncostedLines: number;
  closedShifts: {
    terminalName: string;
    cashierName: string;
    expectedCash: number;
    countedCash: number;
    variance: number;
  }[];
  pettyByCategory: { category: string; amount: number }[];
  expensesTotal: number;
  lowStockCount: number;
  lowStockItems: { name: string; stockMilli: number; uom: string }[];
  expiringCount: number;
  expiringItems: { name: string; batchNo: string; expiryDate: string; qtyMilli: number; uom: string }[];
  topOutstandingParties: { name: string; phone: string | null; balance: number }[];
}

export async function buildOwnerDigest(
  db: ReportDb,
  dateStr = istDateStr(new Date()),
  storeName = "Semart"
): Promise<OwnerDigestData> {
  const { start, endExclusive } = istRangeBounds(dateStr, dateStr);
  const expiryCutoff = addDays(dateStr, 30);

  const [
    [salesAgg],
    [profitAgg],
    closedShifts,
    pettyByCategory,
    [expAgg],
    lowStockItems,
    [lowStockCountRow],
    expiringItems,
    [expiringCountRow],
    topOutstandingParties,
  ] = await Promise.all([
    db.$queryRaw<{ sales: number; bills: number }[]>(Prisma.sql`
      SELECT
        COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN o.total ELSE -o.total END), 0)::float8 AS sales,
        (COUNT(*) FILTER (WHERE o.type = 'SALE'))::int AS bills
      FROM "Order" o
      WHERE o."createdAt" >= ${ts(start)} AND o."createdAt" < ${ts(endExclusive)}
        AND o.status <> 'CANCELLED'
    `),
    db.$queryRaw<{ profit: number; uncosted: number }[]>(Prisma.sql`
      SELECT
        COALESCE(SUM(
          CASE WHEN oi."costAtSale" IS NOT NULL THEN
            (CASE WHEN o.type = 'SALE' THEN 1 ELSE -1 END)
            * (COALESCE(oi."netAtSale", oi.subtotal - oi.discount - oi."billDiscount") - ROUND(oi."costAtSale"::numeric * oi."qtyMilli" / 1000))
          ELSE 0 END
        ), 0)::float8 AS profit,
        (COUNT(*) FILTER (WHERE oi."costAtSale" IS NULL))::int AS uncosted
      FROM "OrderItem" oi
      JOIN "Order" o ON o.id = oi."orderId"
      WHERE o."createdAt" >= ${ts(start)} AND o."createdAt" < ${ts(endExclusive)}
        AND o.status <> 'CANCELLED'
    `),
    db.$queryRaw<OwnerDigestData["closedShifts"]>(Prisma.sql`
      SELECT
        t.name AS "terminalName",
        COALESCE(u.name, u.email, 'Cashier') AS "cashierName",
        s."expectedCash"::float8 AS "expectedCash",
        COALESCE(s."countedCash", 0)::float8 AS "countedCash",
        COALESCE(s.variance, COALESCE(s."countedCash", 0) - s."expectedCash")::float8 AS variance
      FROM "Shift" s
      JOIN "Terminal" t ON t.id = s."terminalId"
      JOIN "User" u ON u.id = s."cashierId"
      WHERE s."storeId" = 'main'
        AND s.status = 'CLOSED'
        AND s."closedAt" >= ${ts(start)} AND s."closedAt" < ${ts(endExclusive)}
      ORDER BY s."closedAt" ASC
    `),
    db.$queryRaw<{ category: string; amount: number }[]>(Prisma.sql`
      SELECT
        COALESCE(NULLIF(TRIM(c.category), ''), 'misc') AS category,
        COALESCE(SUM(CASE WHEN c.direction = 'OUT' THEN c.amount ELSE -c.amount END), 0)::float8 AS amount
      FROM "CashbookEntry" c
      WHERE c."storeId" = 'main'
        AND c.type = 'PETTY_PAYOUT'
        AND c."createdAt" >= ${ts(start)} AND c."createdAt" < ${ts(endExclusive)}
      GROUP BY 1
      HAVING COALESCE(SUM(CASE WHEN c.direction = 'OUT' THEN c.amount ELSE -c.amount END), 0) <> 0
      ORDER BY amount DESC, category ASC
    `),
    db.$queryRaw<{ total: number }[]>(Prisma.sql`
      SELECT COALESCE(SUM(CASE WHEN c.direction = 'OUT' THEN c.amount ELSE -c.amount END), 0)::float8 AS total
      FROM "CashbookEntry" c
      WHERE c."storeId" = 'main'
        AND c.type = 'EXPENSE'
        AND c."createdAt" >= ${ts(start)} AND c."createdAt" < ${ts(endExclusive)}
    `),
    db.$queryRaw<{ name: string; stockMilli: number; uom: string }[]>(Prisma.sql`
      SELECT p.name, p."stockMilli"::int AS "stockMilli", LOWER(p.uom::text) AS uom
      FROM "Product" p
      WHERE p."isActive" = true AND p."storeId" = 'main' AND p."stockMilli" <= p."lowStockMilli"
      ORDER BY p."stockMilli" ASC, p.name ASC
      LIMIT 10
    `),
    db.$queryRaw<{ cnt: number }[]>(Prisma.sql`
      SELECT COUNT(*)::int AS cnt
      FROM "Product" p
      WHERE p."isActive" = true AND p."storeId" = 'main' AND p."stockMilli" <= p."lowStockMilli"
    `),
    db.$queryRaw<{ name: string; batchNo: string; expiryDate: string; qtyMilli: number; uom: string }[]>(Prisma.sql`
      SELECT
        p.name,
        b."batchNo",
        to_char(b."expiryDate", 'YYYY-MM-DD') AS "expiryDate",
        b."qtyMilli"::int AS "qtyMilli",
        LOWER(p.uom::text) AS uom
      FROM "Batch" b
      JOIN "Product" p ON p.id = b."productId"
      WHERE p."isActive" = true AND p."storeId" = 'main'
        AND b."qtyMilli" > 0
        AND b."expiryDate" IS NOT NULL
        AND b."expiryDate" <= ${expiryCutoff}::date
      ORDER BY b."expiryDate" ASC
      LIMIT 10
    `),
    db.$queryRaw<{ cnt: number }[]>(Prisma.sql`
      SELECT COUNT(*)::int AS cnt
      FROM "Batch" b
      JOIN "Product" p ON p.id = b."productId"
      WHERE p."isActive" = true AND p."storeId" = 'main'
        AND b."qtyMilli" > 0
        AND b."expiryDate" IS NOT NULL
        AND b."expiryDate" <= ${expiryCutoff}::date
    `),
    db.$queryRaw<{ name: string; phone: string | null; balance: number }[]>(Prisma.sql`
      SELECT name, phone, balance::float8 AS balance
      FROM "Party"
      WHERE balance > 0
      ORDER BY balance DESC, name ASC
      LIMIT 5
    `),
  ]);

  return {
    date: dateStr,
    storeName,
    sales: salesAgg?.sales ?? 0,
    profit: profitAgg?.profit ?? 0,
    billsCount: salesAgg?.bills ?? 0,
    uncostedLines: profitAgg?.uncosted ?? 0,
    closedShifts,
    pettyByCategory,
    expensesTotal: expAgg?.total ?? 0,
    lowStockCount: lowStockCountRow?.cnt ?? 0,
    lowStockItems,
    expiringCount: expiringCountRow?.cnt ?? 0,
    expiringItems,
    topOutstandingParties,
  };
}

export function formatDigestWhatsAppText(d: OwnerDigestData): string {
  const lines: string[] = [
    `*${d.storeName} — Daily Summary (${d.date})*`,
    ``,
    `*Sales:* ${formatMoneyINR(d.sales)} (${d.billsCount} bills)`,
    `*Gross Profit:* ${formatMoneyINR(d.profit)}${d.uncostedLines > 0 ? ` (${d.uncostedLines} uncosted lines)` : ""}`,
    `*Expenses:* ${formatMoneyINR(d.expensesTotal)}`,
  ];

  if (d.pettyByCategory.length > 0) {
    lines.push(`*Petty Payouts:*`);
    for (const p of d.pettyByCategory) {
      lines.push(`  • ${p.category}: ${formatMoneyINR(p.amount)}`);
    }
  } else {
    lines.push(`*Petty Payouts:* ₹0.00`);
  }

  if (d.closedShifts.length > 0) {
    lines.push(``, `*Closed Shifts (Expected vs Counted):*`);
    for (const s of d.closedShifts) {
      const sign = s.variance > 0 ? "+" : "";
      lines.push(
        `  • ${s.terminalName} (${s.cashierName}): Exp ${formatMoneyINR(s.expectedCash)} | Counted ${formatMoneyINR(s.countedCash)} (Diff ${sign}${formatMoneyINR(s.variance)})`
      );
    }
  }

  lines.push(``, `*Stock Alerts:* ${d.lowStockCount} low stock, ${d.expiringCount} expiring (30d)`);
  for (const item of d.lowStockItems.slice(0, 5)) {
    lines.push(`  • Low: ${item.name} (${formatQtyMilli(item.stockMilli, item.uom)})`);
  }
  for (const b of d.expiringItems.slice(0, 5)) {
    lines.push(`  • Exp ${b.expiryDate}: ${b.name} [${b.batchNo}] (${formatQtyMilli(b.qtyMilli, b.uom)})`);
  }

  if (d.topOutstandingParties.length > 0) {
    lines.push(``, `*Top 5 Outstanding Parties:*`);
    for (const pt of d.topOutstandingParties) {
      lines.push(`  • ${pt.name}: ${formatMoneyINR(pt.balance)}`);
    }
  }

  return lines.join("\n");
}

export function formatDigestEmailHtml(d: OwnerDigestData): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const pettyRows = d.pettyByCategory.length
    ? d.pettyByCategory
        .map(
          (p) =>
            `<tr><td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${esc(p.category)}</td><td style="padding:4px 8px;text-align:right;border-bottom:1px solid #e2e8f0">${formatMoneyINR(p.amount)}</td></tr>`
        )
        .join("")
    : `<tr><td colspan="2" style="padding:4px 8px;color:#64748b">None</td></tr>`;

  const shiftRows = d.closedShifts.length
    ? d.closedShifts
        .map(
          (s) =>
            `<tr><td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${esc(s.terminalName)} (${esc(s.cashierName)})</td><td style="padding:4px 8px;text-align:right;border-bottom:1px solid #e2e8f0">${formatMoneyINR(s.expectedCash)}</td><td style="padding:4px 8px;text-align:right;border-bottom:1px solid #e2e8f0">${formatMoneyINR(s.countedCash)}</td><td style="padding:4px 8px;text-align:right;border-bottom:1px solid #e2e8f0">${formatMoneyINR(s.variance)}</td></tr>`
        )
        .join("")
    : `<tr><td colspan="4" style="padding:4px 8px;color:#64748b">No shifts closed today</td></tr>`;

  const partyRows = d.topOutstandingParties.length
    ? d.topOutstandingParties
        .map(
          (pt) =>
            `<tr><td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${esc(pt.name)}</td><td style="padding:4px 8px;text-align:right;border-bottom:1px solid #e2e8f0">${formatMoneyINR(pt.balance)}</td></tr>`
        )
        .join("")
    : `<tr><td colspan="2" style="padding:4px 8px;color:#64748b">No outstanding receivables</td></tr>`;

  return `<!DOCTYPE html>
<html>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f8fafc;padding:24px;color:#0f172a">
  <div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px">
    <h1 style="margin:0 0 4px;font-size:20px">${esc(d.storeName)} — Daily Owner Digest</h1>
    <p style="margin:0 0 16px;color:#64748b;font-size:13px">Date: ${esc(d.date)} (IST)</p>
    <table width="100%" cellspacing="0" cellpadding="8" style="background:#f1f5f9;border-radius:8px;margin-bottom:16px">
      <tr>
        <td><strong>Sales</strong><br/>${formatMoneyINR(d.sales)} (${d.billsCount} bills)</td>
        <td><strong>Gross Profit</strong><br/>${formatMoneyINR(d.profit)}</td>
        <td><strong>Expenses</strong><br/>${formatMoneyINR(d.expensesTotal)}</td>
      </tr>
    </table>
    <h3 style="margin:16px 0 6px;font-size:14px">Closed Shifts</h3>
    <table width="100%" cellspacing="0" style="font-size:13px;border-collapse:collapse">
      <tr style="background:#f8fafc;text-align:left"><th style="padding:4px 8px">Shift</th><th style="padding:4px 8px;text-align:right">Expected</th><th style="padding:4px 8px;text-align:right">Counted</th><th style="padding:4px 8px;text-align:right">Variance</th></tr>
      ${shiftRows}
    </table>
    <h3 style="margin:16px 0 6px;font-size:14px">Petty Payouts by Category</h3>
    <table width="100%" cellspacing="0" style="font-size:13px;border-collapse:collapse">${pettyRows}</table>
    <h3 style="margin:16px 0 6px;font-size:14px">Inventory Alerts</h3>
    <p style="margin:0;font-size:13px">Low stock items: <strong>${d.lowStockCount}</strong> &nbsp;|&nbsp; Expiring in 30 days: <strong>${d.expiringCount}</strong></p>
    <h3 style="margin:16px 0 6px;font-size:14px">Top 5 Outstanding Parties</h3>
    <table width="100%" cellspacing="0" style="font-size:13px;border-collapse:collapse">${partyRows}</table>
  </div>
</body>
</html>`;
}
