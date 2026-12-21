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

/**
 * Optional cutover: RECONCILE_SINCE (ISO timestamp) limits the payment and cash checks to
 * orders/shifts created on or after it, so pre-ledger history cannot raise alerts.
 */
function reconcileSince(): Date {
  const raw = process.env.RECONCILE_SINCE;
  const d = raw ? new Date(raw) : null;
  return d && !Number.isNaN(d.getTime()) ? d : new Date(0);
}

export async function runReconcile(client: PrismaClient = db): Promise<DriftRow[]> {
  const since = reconcileSince();
  return client.$transaction(async (tx) => {
    await tx.$executeRaw`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`;
    return tx.$queryRaw<DriftRow[]>`
      WITH stock AS (
        SELECT "productId", SUM("deltaMilli") AS delta FROM "StockMovement" GROUP BY "productId"
      ), parties AS (
        SELECT "partyId", SUM("debit"::bigint - "credit") AS balance
        FROM "PartyLedgerEntry" GROUP BY "partyId"
      ), payments AS (
        SELECT "orderId", SUM("amount") FILTER (WHERE "status" = 'COLLECTED') AS collected,
               SUM("amount") AS net
        FROM "Payment" GROUP BY "orderId"
      ), drawer AS (
        SELECT "shiftId", SUM(CASE WHEN "direction" = 'IN' THEN "amount" ELSE -"amount" END) AS balance
        FROM "CashbookEntry"
        WHERE "account" = 'CASH_DRAWER' AND "shiftId" IS NOT NULL
        GROUP BY "shiftId"
      ), returned AS (
        SELECT line."originalLineId", SUM(line."qtyMilli") AS quantity
        FROM "OrderItem" line JOIN "Order" r ON r.id = line."orderId"
        WHERE r.type = 'SALE_RETURN' AND r.status <> 'CANCELLED'
        GROUP BY line."originalLineId"
      ), cash AS (
        SELECT "refId", account, SUM(CASE WHEN direction = 'IN' THEN amount ELSE -amount END) AS net
        FROM "CashbookEntry" WHERE "refType" IN ('Order', 'OrderVoid') AND type IN ('SALE', 'SALE_REFUND')
        GROUP BY "refId", account
      ), tender AS (
        SELECT o.id, CASE p.method WHEN 'CASH' THEN 'CASH_DRAWER' WHEN 'UPI' THEN 'UPI' ELSE 'BANK' END AS account,
               SUM(CASE WHEN o.type = 'SALE_RETURN' THEN -p.amount ELSE p.amount END) AS net
        FROM "Order" o JOIN "Payment" p ON p."orderId" = o.id
        WHERE o.channel = 'POS' AND o."shiftId" IS NOT NULL AND p.method IN ('CASH', 'UPI', 'CARD')
        GROUP BY o.id, 2
      ), party_sales AS (
        SELECT "refId", SUM(debit::bigint - credit) AS net FROM "PartyLedgerEntry"
        WHERE "refType" IN ('Order', 'OrderVoid') AND type IN ('SALE', 'SALE_RETURN')
        GROUP BY "refId"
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
      SELECT 'payment', o."id", o."total", COALESCE(p.collected, 0)
      FROM "Order" o LEFT JOIN payments p ON p."orderId" = o."id"
      WHERE o."paymentStatus" = 'COLLECTED' AND o."total" <> COALESCE(p.collected, 0)
        AND o."createdAt" >= ${since}
      UNION ALL
      SELECT 'return payment', o.id, o.total, COALESCE(p.net, 0)
      FROM "Order" o LEFT JOIN payments p ON p."orderId" = o.id
      WHERE o.type = 'SALE_RETURN' AND o.status <> 'CANCELLED' AND o.total <> COALESCE(p.net, 0)
      UNION ALL
      SELECT 'void payment', o.id, COALESCE(p.net, 0), 0
      FROM "Order" o LEFT JOIN payments p ON p."orderId" = o.id
      WHERE o.channel = 'POS' AND o.type = 'SALE' AND o."shiftId" IS NOT NULL AND o.status = 'CANCELLED'
        AND COALESCE(p.net, 0) <> 0
      UNION ALL
      SELECT 'returned quantity', line.id, line."returnedQtyMilli", COALESCE(r.quantity, 0)
      FROM "OrderItem" line LEFT JOIN returned r ON r."originalLineId" = line.id
      WHERE line."returnedQtyMilli" <> COALESCE(r.quantity, 0) OR line."returnedQtyMilli" > line."qtyMilli"
      UNION ALL
      SELECT 'POS ' || COALESCE(t.account, c.account::text), o.id, COALESCE(c.net, 0), COALESCE(t.net, 0)
      FROM tender t FULL JOIN cash c ON c."refId" = t.id AND c.account::text = t.account
      JOIN "Order" o ON o.id = COALESCE(t.id, c."refId")
      WHERE o.channel = 'POS' AND o."shiftId" IS NOT NULL AND COALESCE(c.net, 0) <> COALESCE(t.net, 0)
        AND o."createdAt" >= ${since}
      UNION ALL
      SELECT 'POS khata', o.id, COALESCE(l.net, 0),
             CASE WHEN o.type = 'SALE_RETURN' AND o."paymentMethod" = 'CREDIT' THEN -o.total ELSE o."dueAmount" END
      FROM "Order" o LEFT JOIN party_sales l ON l."refId" = o.id
      WHERE o.channel = 'POS' AND o."shiftId" IS NOT NULL AND COALESCE(l.net, 0) <>
            CASE WHEN o.type = 'SALE_RETURN' AND o."paymentMethod" = 'CREDIT' THEN -o.total ELSE o."dueAmount" END
      UNION ALL
      SELECT 'cash drawer', s."id", s."expectedCash", COALESCE(d.balance, 0)
      FROM "Shift" s LEFT JOIN drawer d ON d."shiftId" = s."id"
      WHERE s."expectedCash" <> COALESCE(d.balance, 0) AND s."openedAt" >= ${since}
      ORDER BY ledger, id
    `;
  });
}
