import { CashbookAccount, type CashbookDirection, type CashbookEntryType, type Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { LedgerReference } from "./partyLedger";

interface CashEntry {
  account: CashbookAccount;
  direction: CashbookDirection;
  type: CashbookEntryType;
  amount: number;
  storeId?: string;
  category?: string;
  paidTo?: string;
  note?: string;
  ref?: LedgerReference;
  shiftId?: string;
  terminalId?: string;
  actorId?: string | null;
  approvedById?: string;
  attachmentUrl?: string;
  reversalOfId?: string;
  createdAt?: Date;
  closedShift?: boolean;
}

export async function postCash(tx: Prisma.TransactionClient, entry: CashEntry) {
  const { ref, storeId = "main", closedShift = false, ...data } = entry;
  if (!Number.isInteger(data.amount) || data.amount <= 0 || data.amount > 2_147_483_647) {
    throw new RangeError("Cashbook amount must be a positive integer in paise");
  }

  if (data.shiftId) {
    const delta = data.account === "CASH_DRAWER" ? signed(data.direction, data.amount) : 0;
    const shift = await tx.shift.update({
      where: { id: data.shiftId, storeId, status: closedShift ? "CLOSED" : "OPEN", terminalId: data.terminalId },
      data: {
        expectedCash: { increment: delta },
        variance: closedShift && delta ? { decrement: delta } : undefined,
      },
      select: { terminalId: true },
    });
    data.terminalId = shift.terminalId;
  }
  return tx.cashbookEntry.create({
    data: { ...data, createdAt: data.createdAt ?? new Date(), storeId, refType: ref?.type, refId: ref?.id },
  });
}

function signed(direction: CashbookDirection, amount: number): number {
  return direction === "IN" ? amount : -amount;
}

export async function getBalance(account: CashbookAccount, at?: Date, storeId = "main") {
  const rows = await db.cashbookEntry.groupBy({
    by: ["direction"],
    where: { account, storeId, createdAt: at ? { lte: at } : undefined },
    _sum: { amount: true },
  });
  return rows.reduce((balance, row) => balance + signed(row.direction, row._sum.amount ?? 0), 0);
}

function emptyCashflow() {
  return {
    opening: 0,
    inflowsByType: {} as Partial<Record<CashbookEntryType, number>>,
    outflowsByType: {} as Partial<Record<CashbookEntryType, number>>,
    outflowsByCategory: Object.create(null) as Record<string, number>,
    closing: 0,
  };
}

type Cashflow = ReturnType<typeof emptyCashflow>;

interface CashflowRow {
  account: CashbookAccount;
  direction: CashbookDirection;
  type: CashbookEntryType | null;
  category: string | null;
  opening: boolean;
  amount: bigint;
}

function addCashflow(flow: Cashflow, row: CashflowRow, amount: number) {
  flow.closing += signed(row.direction, amount);
  if (row.opening) {
    flow.opening += signed(row.direction, amount);
  } else if (row.type) {
    const totals = row.direction === "IN" ? flow.inflowsByType : flow.outflowsByType;
    totals[row.type] = (totals[row.type] ?? 0) + amount;
    if (row.direction === "OUT" && row.category) {
      flow.outflowsByCategory[row.category] = (flow.outflowsByCategory[row.category] ?? 0) + amount;
    }
  }
}

/** Includes entries from `from` (inclusive) to `to` (exclusive). */
export async function getCashflow({ from, to, storeId = "main" }: { from: Date; to: Date; storeId?: string }) {
  if (!(from < to)) throw new RangeError("Cashflow requires from to precede to");
  const rows = await db.$queryRaw<CashflowRow[]>`
    SELECT "account", "direction", "type", "category", "opening", SUM("amount") AS "amount"
    FROM (
      SELECT "account", "direction", "amount", "createdAt" < (${from}::timestamptz AT TIME ZONE 'UTC') AS "opening",
             CASE WHEN "createdAt" >= (${from}::timestamptz AT TIME ZONE 'UTC') THEN "type" END AS "type",
             CASE WHEN "createdAt" >= (${from}::timestamptz AT TIME ZONE 'UTC') THEN "category" END AS "category"
      FROM "CashbookEntry" WHERE "storeId" = ${storeId} AND "createdAt" < (${to}::timestamptz AT TIME ZONE 'UTC')
    ) entries
    GROUP BY "account", "direction", "opening", "type", "category"
  `;
  const accounts = {
    [CashbookAccount.CASH_DRAWER]: emptyCashflow(),
    [CashbookAccount.UPI]: emptyCashflow(),
    [CashbookAccount.BANK]: emptyCashflow(),
    [CashbookAccount.OWNER]: emptyCashflow(),
  };
  const combined = emptyCashflow();
  for (const row of rows) {
    addCashflow(accounts[row.account], row, Number(row.amount));
    addCashflow(combined, row, Number(row.amount));
  }
  return { accounts, combined };
}
