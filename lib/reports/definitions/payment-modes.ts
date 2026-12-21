import { Prisma } from "@prisma/client";
import type { ReportDefinition } from "../types";
import { channelFilter, istCol, ts } from "../sql";
import { channelFilterDef, channelSchema, type ChannelParams } from "./common";

/** P4-11: collected money per day by payment mode, from the Payment table (match against bank/UPI settlement). */
export const paymentModes: ReportDefinition<ChannelParams> = {
  id: "payment-modes",
  title: "Payment-mode reconciliation",
  description: "Collected amount per day by Cash / UPI / Card / COD / Other, for matching with settlements.",
  group: "Money",
  paramsSchema: channelSchema,
  filters: [channelFilterDef],
  columns: [
    { key: "date", label: "Date", type: "date" },
    { key: "payments", label: "Payments", type: "int", total: "sum" },
    { key: "cash", label: "Cash", type: "money", total: "sum" },
    { key: "upi", label: "UPI", type: "money", total: "sum" },
    { key: "card", label: "Card", type: "money", total: "sum" },
    { key: "cod", label: "COD", type: "money", total: "sum" },
    { key: "other", label: "Other", type: "money", total: "sum" },
    { key: "total", label: "Total collected", type: "money", total: "sum" },
  ],
  async run(db, p) {
    return db.$queryRaw<any[]>(Prisma.sql`
      SELECT to_char(${istCol('pay."paidAt"')}, 'YYYY-MM-DD') AS date,
        COUNT(*)::int AS payments,
        COALESCE(SUM(pay.amount) FILTER (WHERE pay.method = 'CASH'), 0)::float8 AS cash,
        COALESCE(SUM(pay.amount) FILTER (WHERE pay.method = 'UPI'), 0)::float8 AS upi,
        COALESCE(SUM(pay.amount) FILTER (WHERE pay.method = 'CARD'), 0)::float8 AS card,
        COALESCE(SUM(pay.amount) FILTER (WHERE pay.method = 'COD'), 0)::float8 AS cod,
        COALESCE(SUM(pay.amount) FILTER (WHERE pay.method NOT IN ('CASH','UPI','CARD','COD')), 0)::float8 AS other,
        COALESCE(SUM(pay.amount), 0)::float8 AS total
      FROM "Payment" pay
      JOIN "Order" o ON o.id = pay."orderId"
      WHERE pay."paidAt" >= ${ts(p.start)} AND pay."paidAt" < ${ts(p.endExclusive)}
        AND pay.status = 'COLLECTED'
        AND o.status <> 'CANCELLED'
        ${channelFilter(p.channel)}
      GROUP BY 1 ORDER BY 1`);
  },
};
