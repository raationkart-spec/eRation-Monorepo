import type { PrismaClient } from "@prisma/client";
import { db } from "@/lib/db";

export type DriftRow = {
  ledger: string;
  id: string;
  recorded: bigint;
  expected: bigint;
};

export type SerializedDriftRow = {
  ledger: string;
  id: string;
  recorded: string;
  expected: string;
};

export function serializeDrifts(rows: DriftRow[]): SerializedDriftRow[] {
  return rows.map((row) => ({
    ledger: row.ledger,
    id: row.id,
    recorded: row.recorded.toString(),
    expected: row.expected.toString(),
  }));
}

export async function runReconcile(client: PrismaClient = db): Promise<DriftRow[]> {
  return client.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    return tx.$queryRaw<DriftRow[]>`
      WITH stock AS (
        SELECT "productId", SUM("deltaMilli") AS delta FROM "StockMovement" GROUP BY "productId"
      ), parties AS (
        SELECT "partyId", SUM("debit"::bigint - "credit") AS balance
        FROM "PartyLedgerEntry" GROUP BY "partyId"
      ), payments AS (
        SELECT "orderId", SUM("amount") AS total
        FROM "Payment" WHERE "status" = 'COLLECTED' GROUP BY "orderId"
      ), drawer AS (
        SELECT "shiftId", SUM(CASE WHEN "direction" = 'IN' THEN "amount" ELSE -"amount" END) AS balance
        FROM "CashbookEntry"
        WHERE "account" = 'CASH_DRAWER' AND "shiftId" IS NOT NULL
        GROUP BY "shiftId"
      )
      SELECT 'stock' AS ledger, p."id", p."stockMilli"::bigint AS recorded,
             p."openingStockMilli" + COALESCE(s.delta, 0) AS expected
      FROM "Product" p LEFT JOIN stock s ON s."productId" = p."id"
      WHERE p."stockMilli" <> p."openingStockMilli" + COALESCE(s.delta, 0)
      UNION ALL
      SELECT 'party', p."id", p."balance", COALESCE(l.balance, 0)
      FROM "Party" p LEFT JOIN parties l ON l."partyId" = p."id"
      WHERE p."balance" <> COALESCE(l.balance, 0)
      UNION ALL
      SELECT 'payment', o."id", o."total", COALESCE(p.total, 0)
      FROM "Order" o LEFT JOIN payments p ON p."orderId" = o."id"
      WHERE o."paymentStatus" = 'COLLECTED' AND o."total" <> COALESCE(p.total, 0)
      UNION ALL
      SELECT 'cash drawer', s."id", s."expectedCash", COALESCE(d.balance, 0)
      FROM "Shift" s LEFT JOIN drawer d ON d."shiftId" = s."id"
      WHERE s."expectedCash" <> COALESCE(d.balance, 0)
      ORDER BY ledger, id
    `;
  });
}
