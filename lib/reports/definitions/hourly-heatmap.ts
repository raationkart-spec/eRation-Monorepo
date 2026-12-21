import { Prisma } from "@prisma/client";
import type { ReportDefinition } from "../types";
import { channelFilter, istCol, ts } from "../sql";
import { channelFilterDef, channelSchema, type ChannelParams } from "./common";

export const DOW_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Day-of-week x hour (IST) sales. Sparse rows: only cells with sales are returned. */
export const hourlyHeatmap: ReportDefinition<ChannelParams> = {
  id: "hourly-heatmap",
  title: "Hourly sales heatmap",
  description: "When do customers buy? Bills and sales by weekday and hour (IST).",
  group: "Sales",
  viewer: "heatmap",
  noTotals: true,
  paramsSchema: channelSchema,
  filters: [channelFilterDef],
  columns: [
    { key: "day", label: "Day", type: "text" },
    { key: "hour", label: "Hour (IST)", type: "int" },
    { key: "bills", label: "Bills", type: "int" },
    { key: "sales", label: "Sales", type: "money" },
  ],
  async run(db, p) {
    const rows = await db.$queryRaw<any[]>(Prisma.sql`
      SELECT EXTRACT(DOW FROM ${istCol('o."createdAt"')})::int AS dow,
        EXTRACT(HOUR FROM ${istCol('o."createdAt"')})::int AS hour,
        (COUNT(*) FILTER (WHERE o.type = 'SALE'))::int AS bills,
        COALESCE(SUM(CASE WHEN o.type = 'SALE' THEN o.total ELSE -o.total END), 0)::float8 AS sales
      FROM "Order" o
      WHERE o."createdAt" >= ${ts(p.start)} AND o."createdAt" < ${ts(p.endExclusive)}
        AND o.status <> 'CANCELLED'
        ${channelFilter(p.channel)}
      GROUP BY 1, 2 ORDER BY 1, 2`);
    return rows.map((r) => ({ ...r, day: DOW_LABELS[r.dow] }));
  },
};
