import { Prisma } from "@prisma/client";
import type { ReportDefinition, ReportRow } from "../types";
import { channelFilter, istCol, ts } from "../sql";
import { channelFilterDef, channelSchema, type ChannelParams } from "./common";

const avgBill = (rows: ReportRow[]) => {
  const bills = rows.reduce((s, r) => s + Number(r.bills), 0);
  const net = rows.reduce((s, r) => s + Number(r.net), 0);
  return bills ? Math.round(net / bills) : 0;
};

/** P4-1: day-wise sales summary, split by channel. Excludes CANCELLED orders. */
export const salesSummary: ReportDefinition<ChannelParams> = {
  id: "sales-summary",
  title: "Sales summary (day-wise)",
  description: "Bills, gross sales, discounts, net and average bill per day, with a split by channel.",
  group: "Sales",
  paramsSchema: channelSchema,
  filters: [channelFilterDef],
  columns: [
    { key: "date", label: "Date", type: "date" },
    { key: "bills", label: "Bills", type: "int", total: "sum" },
    { key: "returns", label: "Returns", type: "int", total: "sum" },
    { key: "gross", label: "Gross sales", type: "money", total: "sum" },
    { key: "discounts", label: "Discounts", type: "money", total: "sum" },
    { key: "net", label: "Net sales", type: "money", total: "sum" },
    { key: "avgBill", label: "Avg bill", type: "money", total: avgBill },
    { key: "fees", label: "Delivery/platform fees", type: "money", total: "sum" },
    { key: "total", label: "Billed total", type: "money", total: "sum" },
    { key: "posBills", label: "POS bills", type: "int", total: "sum" },
    { key: "posTotal", label: "POS total", type: "money", total: "sum" },
    { key: "webBills", label: "Web bills", type: "int", total: "sum" },
    { key: "webTotal", label: "Web total", type: "money", total: "sum" },
    { key: "mobileBills", label: "App bills", type: "int", total: "sum" },
    { key: "mobileTotal", label: "App total", type: "money", total: "sum" },
  ],
  async run(db, p) {
    const rows = await db.$queryRaw<any[]>(Prisma.sql`
      SELECT to_char(${istCol('o."createdAt"')}, 'YYYY-MM-DD') AS date,
        (COUNT(*) FILTER (WHERE o.type = 'SALE'))::int AS bills,
        (COUNT(*) FILTER (WHERE o.type = 'SALE_RETURN'))::int AS returns,
        COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN o.subtotal ELSE -o.subtotal END), 0)::float8 AS gross,
        COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN (o.discount + o."tokenDiscount") ELSE -(o.discount + o."tokenDiscount") END), 0)::float8 AS discounts,
        COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN (o.subtotal - o.discount - o."tokenDiscount") ELSE -(o.subtotal - o.discount - o."tokenDiscount") END), 0)::float8 AS net,
        COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN (o."deliveryFee" + o."platformFee") ELSE -(o."deliveryFee" + o."platformFee") END), 0)::float8 AS fees,
        COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN o.total ELSE -o.total END), 0)::float8 AS total,
        (COUNT(*) FILTER (WHERE o.channel = 'POS' AND o.type = 'SALE'))::int AS "posBills",
        COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN o.total ELSE -o.total END) FILTER (WHERE o.channel = 'POS'), 0)::float8 AS "posTotal",
        (COUNT(*) FILTER (WHERE o.channel = 'ONLINE_WEB' AND o.type = 'SALE'))::int AS "webBills",
        COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN o.total ELSE -o.total END) FILTER (WHERE o.channel = 'ONLINE_WEB'), 0)::float8 AS "webTotal",
        (COUNT(*) FILTER (WHERE o.channel = 'ONLINE_MOBILE' AND o.type = 'SALE'))::int AS "mobileBills",
        COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN o.total ELSE -o.total END) FILTER (WHERE o.channel = 'ONLINE_MOBILE'), 0)::float8 AS "mobileTotal"
      FROM "Order" o
      WHERE o."createdAt" >= ${ts(p.start)} AND o."createdAt" < ${ts(p.endExclusive)}
        AND o.status <> 'CANCELLED'
        ${channelFilter(p.channel)}
      GROUP BY 1 ORDER BY 1`);
    return rows.map((r) => ({ ...r, avgBill: r.bills ? Math.round(r.net / r.bills) : 0 }));
  },
};
