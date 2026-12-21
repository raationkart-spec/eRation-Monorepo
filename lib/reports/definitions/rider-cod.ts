import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { ReportDefinition } from "../types";
import { ts } from "../sql";

/** P5-5: per rider COD collected vs deposited vs pending. Collected/deposited are within the range; pending is as of now. */
export const riderCod: ReportDefinition<Record<string, unknown>> = {
  id: "rider-cod",
  title: "Rider COD reconciliation",
  description: "Per rider: deliveries, COD collected (cash / UPI), cash deposited at the counter, and cash still pending with the rider.",
  group: "Money",
  paramsSchema: z.object({}),
  columns: [
    { key: "rider", label: "Rider", type: "text" },
    { key: "deliveries", label: "Deliveries", type: "int", total: "sum" },
    { key: "cashCollected", label: "Cash collected", type: "money", total: "sum" },
    { key: "upiCollected", label: "UPI collected", type: "money", total: "sum" },
    { key: "deposited", label: "Cash deposited", type: "money", total: "sum" },
    { key: "pending", label: "Pending with rider (all time)", type: "money", total: "sum" },
  ],
  async run(db, p) {
    return db.$queryRaw<any[]>(Prisma.sql`
      SELECT COALESCE(u.name, u.email, u.id) AS rider,
        (SELECT COUNT(*) FROM "DeliveryAssignment" d WHERE d."riderId" = u.id
           AND d."deliveredAt" >= ${ts(p.start)} AND d."deliveredAt" < ${ts(p.endExclusive)})::int AS deliveries,
        (SELECT COALESCE(SUM(d."codCollected"), 0) FROM "DeliveryAssignment" d WHERE d."riderId" = u.id AND d."codMethod" = 'CASH'
           AND d."deliveredAt" >= ${ts(p.start)} AND d."deliveredAt" < ${ts(p.endExclusive)})::float8 AS "cashCollected",
        (SELECT COALESCE(SUM(d."codCollected"), 0) FROM "DeliveryAssignment" d WHERE d."riderId" = u.id AND d."codMethod" = 'UPI'
           AND d."deliveredAt" >= ${ts(p.start)} AND d."deliveredAt" < ${ts(p.endExclusive)})::float8 AS "upiCollected",
        (SELECT COALESCE(SUM(c.amount), 0) FROM "CashbookEntry" c WHERE c.type = 'RIDER_COD_DEPOSIT' AND c."refType" = 'RIDER_DEPOSIT'
           AND c."refId" = u.id AND c."createdAt" >= ${ts(p.start)} AND c."createdAt" < ${ts(p.endExclusive)})::float8 AS deposited,
        ((SELECT COALESCE(SUM(d."codCollected"), 0) FROM "DeliveryAssignment" d WHERE d."riderId" = u.id AND d."codMethod" = 'CASH')
          - (SELECT COALESCE(SUM(c.amount), 0) FROM "CashbookEntry" c WHERE c.type = 'RIDER_COD_DEPOSIT' AND c."refType" = 'RIDER_DEPOSIT'
              AND c."refId" = u.id))::float8 AS pending
      FROM "User" u
      WHERE u.role = 'RIDER'
      ORDER BY 1`);
  },
};
