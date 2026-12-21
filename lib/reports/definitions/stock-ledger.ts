import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { ReportDefinition } from "../types";
import { istCol, ts } from "../sql";

export const stockLedgerSchema = z.object({
  productId: z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().min(1).max(80).optional()),
  cursor: z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().min(1).max(120).optional()),
  limit: z.preprocess(
    (v) => (v === "" || v === undefined ? undefined : Number(v)),
    z.number().int().min(1).max(1000).optional()
  ),
});

export type StockLedgerParams = z.infer<typeof stockLedgerSchema>;

function parseCursor(cursor?: string): { createdAt: Date; id: string } | null {
  if (!cursor) return null;
  const idx = cursor.indexOf("|");
  if (idx <= 0) return null;
  const dt = new Date(cursor.slice(0, idx));
  const id = cursor.slice(idx + 1);
  if (Number.isNaN(dt.getTime()) || !id) return null;
  return { createdAt: dt, id };
}

/**
 * P4-6: Stock ledger per item with running balance, cursor-paginated.
 */
export const stockLedger: ReportDefinition<StockLedgerParams> = {
  id: "stock-ledger",
  title: "Stock ledger (per item)",
  description: "Every stock movement for a selected product with running balance, cursor-paginated.",
  group: "Stock",
  paramsSchema: stockLedgerSchema,
  noTotals: true,
  filters: [
    {
      key: "productId",
      label: "Product",
      type: "select",
      options: [{ value: "", label: "Select a product..." }],
    },
  ],
  columns: [
    { key: "date", label: "Date & time (IST)", type: "date" },
    { key: "type", label: "Movement type", type: "text" },
    { key: "referenceId", label: "Ref #", type: "text" },
    { key: "reason", label: "Reason", type: "text" },
    { key: "actor", label: "Actor", type: "text" },
    { key: "delta", label: "Change", type: "qty" },
    { key: "balance", label: "Balance after", type: "qty" },
  ],
  async run(db, p) {
    if (!p.productId) return [];
    const limit = p.limit ?? 200;
    const cur = parseCursor(p.cursor);
    const cursorCond = cur
      ? Prisma.sql`AND (m."createdAt", m.id) > (${ts(cur.createdAt)}, ${cur.id})`
      : Prisma.empty;

    return db.$queryRaw<any[]>(Prisma.sql`
      SELECT
        m.id AS id,
        CONCAT(to_char(m."createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '|', m.id) AS cursor,
        to_char(${istCol('m."createdAt"')}, 'YYYY-MM-DD HH24:MI') AS date,
        m.type::text AS type,
        COALESCE(m."referenceId", '') AS "referenceId",
        COALESCE(m.reason, '') AS reason,
        COALESCE(u.name, u.email, '') AS actor,
        m."deltaMilli"::float8 AS delta,
        LOWER(prod.uom::text) AS "deltaUom",
        m."afterMilli"::float8 AS balance,
        LOWER(prod.uom::text) AS "balanceUom"
      FROM "StockMovement" m
      JOIN "Product" prod ON prod.id = m."productId"
      LEFT JOIN "User" u ON u.id = m."actorId"
      WHERE m."productId" = ${p.productId}
        AND m."createdAt" >= ${ts(p.start)}
        AND m."createdAt" < ${ts(p.endExclusive)}
        ${cursorCond}
      ORDER BY m."createdAt" ASC, m.id ASC
      LIMIT ${limit}
    `);
  },
};
