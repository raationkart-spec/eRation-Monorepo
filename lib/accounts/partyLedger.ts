import type { PartyLedgerEntryType, Prisma } from "@prisma/client";

export interface LedgerReference {
  type: string;
  id: string;
}

interface PartyEntry {
  partyId: string;
  type: PartyLedgerEntryType;
  debit?: number;
  credit?: number;
  ref?: LedgerReference;
  note?: string;
  actorId?: string | null;
  allowOverLimit?: boolean;
}

export async function postEntry(tx: Prisma.TransactionClient, entry: PartyEntry) {
  const { partyId, type, debit = 0, credit = 0, ref, note, actorId, allowOverLimit = false } = entry;
  if (![debit, credit].every((amount) => Number.isInteger(amount) && amount >= 0 && amount <= 2_147_483_647) ||
      (debit > 0) === (credit > 0)) {
    throw new RangeError("A party entry requires one positive debit or credit in paise");
  }

  const delta = debit - credit;
  const [party] = await tx.$queryRaw<{ balance: number }[]>`
    UPDATE "Party"
    SET "balance" = "balance" + ${delta}::integer
    WHERE "id" = ${partyId}
      AND (${allowOverLimit} OR ${delta}::integer <= 0 OR "creditLimit" IS NULL
           OR "balance"::bigint + ${delta}::integer <= "creditLimit")
    RETURNING "balance"
  `;
  if (!party) {
    const exists = await tx.party.findUnique({ where: { id: partyId }, select: { id: true } });
    throw new Error(exists ? "Party credit limit exceeded" : "Party not found");
  }

  return tx.partyLedgerEntry.create({
    data: { partyId, type, debit, credit, balanceAfter: party.balance, refType: ref?.type, refId: ref?.id, note, actorId },
  });
}
