import type { CashbookAccount, PartyType, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { postEntry } from "@/lib/accounts/partyLedger";
import { postCash } from "@/lib/accounts/cashbook";

export class PartyError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export type PayMethod = "CASH" | "UPI" | "CHEQUE" | "BANK";

export const METHOD_ACCOUNT: Record<PayMethod, CashbookAccount> = {
  CASH: "CASH_DRAWER",
  UPI: "UPI",
  CHEQUE: "BANK",
  BANK: "BANK",
};

/** Normalises an Indian phone to its 10 digits. Returns null for blank input. */
export function normalizePhone(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  const digits = String(input).replace(/\D/g, "");
  if (!digits) return null;
  const ten = digits.length > 10 ? digits.slice(-10) : digits;
  if (ten.length !== 10) throw new PartyError("Phone must be a 10-digit number");
  return ten;
}

/** P2-D2: find the app User behind a phone so the party can be linked. */
export async function findUserIdByPhone(tx: Prisma.TransactionClient, phone: string | null, exceptPartyId?: string) {
  if (!phone) return null;
  const user = await tx.user.findFirst({
    where: { phone: { in: [phone, `91${phone}`, `+91${phone}`] } },
    select: { id: true, party: { select: { id: true } } },
  });
  if (!user) return null;
  if (user.party && user.party.id !== exceptPartyId) return null; // already linked to another party
  return user.id;
}

export interface PartyInput {
  type: PartyType;
  name: string;
  phone?: string | null;
  address?: string | null;
  creditLimit?: number | null;
  openingBalance?: number;
}

/** openingBalance: positive = party owes us (to receive), negative = we owe them (to pay). */
export async function createParty(input: PartyInput, actorId?: string | null) {
  const phone = normalizePhone(input.phone);
  const opening = input.openingBalance ?? 0;
  return db.$transaction(async (tx) => {
    const userId = await findUserIdByPhone(tx, phone);
    const party = await tx.party.create({
      data: {
        type: input.type, name: input.name.trim(), phone, address: input.address?.trim() || null,
        creditLimit: input.creditLimit ?? null, openingBalance: opening, userId,
      },
    });
    if (opening !== 0) {
      await postEntry(tx, {
        partyId: party.id, type: "OPENING", debit: opening > 0 ? opening : 0, credit: opening < 0 ? -opening : 0,
        ref: { type: "PARTY", id: party.id }, note: "Opening balance", actorId, allowOverLimit: true,
      });
    }
    return tx.party.findUniqueOrThrow({ where: { id: party.id } });
  });
}

export async function updateParty(id: string, input: Partial<PartyInput>, actorId?: string | null) {
  return db.$transaction(async (tx) => {
    const existing = await tx.party.findUnique({ where: { id } });
    if (!existing) throw new PartyError("Party not found", 404);
    const data: Prisma.PartyUpdateInput = {};
    if (input.name !== undefined) data.name = input.name.trim();
    if (input.type !== undefined) data.type = input.type;
    if (input.address !== undefined) data.address = input.address?.trim() || null;
    if (input.creditLimit !== undefined) data.creditLimit = input.creditLimit;
    if (input.phone !== undefined) {
      const phone = normalizePhone(input.phone);
      data.phone = phone;
      const userId = await findUserIdByPhone(tx, phone, id);
      data.user = userId ? { connect: { id: userId } } : { disconnect: true };
    }
    if (input.openingBalance !== undefined && input.openingBalance !== existing.openingBalance) {
      const delta = input.openingBalance - existing.openingBalance;
      data.openingBalance = input.openingBalance;
      await postEntry(tx, {
        partyId: id, type: "ADJUSTMENT", debit: delta > 0 ? delta : 0, credit: delta < 0 ? -delta : 0,
        ref: { type: "PARTY", id }, note: "Opening balance corrected", actorId, allowOverLimit: true,
      });
    }
    return tx.party.update({ where: { id }, data });
  });
}

export interface PaymentInput {
  partyId: string;
  amount: number;
  method: PayMethod;
  note?: string | null;
  reference?: string | null;
  clientRef?: string | null;
  actorId?: string | null;
}

/**
 * Payment received from a customer (direction "IN") or paid to a supplier ("OUT").
 * Posts the party ledger and the cash book in one transaction. `clientRef` makes retries idempotent.
 */
export async function recordPayment(direction: "IN" | "OUT", input: PaymentInput) {
  const { partyId, amount, method, actorId } = input;
  if (!Number.isInteger(amount) || amount <= 0) throw new PartyError("Amount must be a positive number");
  const refType = direction === "IN" ? "PARTY_PAYMENT_IN" : "PARTY_PAYMENT_OUT";
  const refId = input.clientRef?.trim() || crypto.randomUUID();
  const note = [input.note?.trim(), input.reference?.trim() && `Ref ${input.reference.trim()}`, method]
    .filter(Boolean).join(" · ");

  return db.$transaction(async (tx) => {
    if (input.clientRef) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${refType}:${partyId}:${refId}`}))`;
      const dup = await tx.partyLedgerEntry.findFirst({ where: { partyId, refType, refId } });
      if (dup) return { entry: dup, replayed: true };
    }
    const party = await tx.party.findUnique({ where: { id: partyId }, select: { type: true } });
    if (!party) throw new PartyError("Party not found", 404);
    if (direction === "OUT" && party.type === "CUSTOMER") throw new PartyError("Payments out go to suppliers only");

    const entry = await postEntry(tx, {
      partyId,
      type: direction === "IN" ? "PAYMENT_IN" : "PAYMENT_OUT",
      credit: direction === "IN" ? amount : 0,
      debit: direction === "OUT" ? amount : 0,
      ref: { type: refType, id: refId },
      note, actorId, allowOverLimit: true,
    });
    await postCash(tx, {
      account: METHOD_ACCOUNT[method],
      direction,
      type: direction === "IN" ? "KHATA_COLLECTION" : "SUPPLIER_PAYMENT",
      amount,
      note,
      ref: { type: refType, id: refId },
      actorId,
    });
    return { entry, replayed: false };
  }, { maxWait: 10_000, timeout: 15_000 });
}

export interface StatementRow {
  id: string;
  at: string;
  type: string;
  debit: number;
  credit: number;
  balance: number;
  note: string | null;
  refType: string | null;
  refId: string | null;
}

/** `to` is exclusive. Opening = balanceAfter of the last entry before `from`. */
export async function getStatement(partyId: string, from?: Date, to?: Date) {
  const party = await db.party.findUnique({ where: { id: partyId } });
  if (!party) throw new PartyError("Party not found", 404);
  const createdAt = { ...(from && { gte: from }), ...(to && { lt: to }) };
  const [before, entries] = await Promise.all([
    from
      ? db.partyLedgerEntry.findFirst({
          where: { partyId, createdAt: { lt: from } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { balanceAfter: true },
        })
      : null,
    db.partyLedgerEntry.findMany({
      where: { partyId, ...(from || to ? { createdAt } : {}) },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
  ]);
  const rows: StatementRow[] = entries.map((e) => ({
    id: e.id, at: e.createdAt.toISOString(), type: e.type, debit: e.debit, credit: e.credit,
    balance: e.balanceAfter, note: e.note, refType: e.refType, refId: e.refId,
  }));
  const opening = before?.balanceAfter ?? 0;
  const closing = rows.length ? rows[rows.length - 1].balance : opening;
  return { party, opening, closing, rows,
    totals: { debit: rows.reduce((s, r) => s + r.debit, 0), credit: rows.reduce((s, r) => s + r.credit, 0) } };
}

/** FIFO: money received (credits) settles the oldest bills first. */
export function allocateFifo<T extends { id: string; amount: number }>(bills: T[], settled: number) {
  let left = Math.max(0, settled);
  return bills.map((bill) => {
    const paid = Math.min(bill.amount, left);
    left -= paid;
    return { ...bill, paid, outstanding: bill.amount - paid };
  });
}

export function buildReminder(opts: {
  name: string; phone: string | null; balance: number; storeName: string; upiVpa?: string | null;
}) {
  const { name, phone, balance, storeName, upiVpa } = opts;
  const rupees = (balance / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const lines = [
    `Namaste ${name} ji,`,
    `${storeName} se yaad dilana tha ki aapka ₹${rupees} baaki hai. Kripya jald se jald payment kar dein.`,
  ];
  if (upiVpa) {
    const upi = `upi://pay?pa=${encodeURIComponent(upiVpa)}&pn=${encodeURIComponent(storeName)}&am=${(balance / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent("Khata payment")}`;
    lines.push(`UPI se pay karein: ${upi}`);
  }
  lines.push("Dhanyavaad! 🙏");
  const message = lines.join("\n");
  const digits = phone ? `91${phone}` : "";
  return { message, url: `https://wa.me/${digits}?text=${encodeURIComponent(message)}` };
}
