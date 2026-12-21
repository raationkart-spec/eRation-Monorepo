import type { z } from "zod";
import { db } from "@/lib/db";
import { postCash } from "@/lib/accounts/cashbook";
import { cashMovementTypes, type cashMovementSchema, type reverseCashSchema } from "@/lib/schemas/pos";
import { audit, lockOpenShift, moneySum, PosError, type PosActor, posTransaction, requireDrawerCash, requirePermission, storeConfig } from "./operations";
import { verifyStaffPin } from "./pin";

type CashInput = z.infer<typeof cashMovementSchema>;
type ReverseInput = z.infer<typeof reverseCashSchema>;
const movementTypes = [...cashMovementTypes];

export async function addCashMovement(actor: PosActor, input: CashInput) {
  requirePermission(actor, input.type === "PETTY_PAYOUT" ? "pos.petty_payout" :
    input.type === "CASH_IN" ? "pos.shift" : "cashbook.expense");
  const preliminary = await db.shift.findFirst({
    where: { id: input.shiftId, terminalId: input.terminalId, cashierId: actor.id, status: "OPEN" },
    select: { storeId: true },
  });
  if (!preliminary) throw new PosError(409, "An open shift for this cashier and terminal is required");
  const config = await storeConfig(db, preliminary.storeId);
  const needsApproval = input.type === "PETTY_PAYOUT" && input.amount > (config?.pettyPayoutMaxWithoutApproval ?? 5000);
  if (needsApproval && (!input.approverId || !input.pin)) throw new PosError(403, "Manager PIN approval required");
  const approval = needsApproval ? await verifyStaffPin(input.approverId!, input.pin!, true) : null;
  return posTransaction(async tx => {
    const shift = await lockOpenShift(tx, actor, input.shiftId, input.terminalId);
    const current = await storeConfig(tx, shift.storeId);
    if (input.type === "PETTY_PAYOUT" && input.amount > (current?.pettyPayoutMaxWithoutApproval ?? 5000)) {
      if (!approval) throw new PosError(403, "Manager PIN approval required");
      const [active] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE id = ${approval.user.id} AND "isActive" AND role IN ('ADMIN', 'MANAGER')
        AND "posPinHash" = ${approval.hash} FOR SHARE
      `;
      if (!active) throw new PosError(403, "Manager PIN approval is no longer valid");
    }
    if (input.type === "CASH_IN") moneySum([shift.expectedCash, input.amount]);
    else requireDrawerCash(shift, input.amount);
    const entry = await postCash(tx, {
      account: "CASH_DRAWER", direction: input.type === "CASH_IN" ? "IN" : "OUT", type: input.type,
      amount: input.amount, category: input.category, paidTo: input.paidTo, note: input.note,
      attachmentUrl: input.attachmentUrl, approvedById: approval?.user.id, actorId: actor.id,
      shiftId: shift.id, terminalId: shift.terminalId, storeId: shift.storeId,
    });
    if (input.type === "BANK_DEPOSIT") {
      await postCash(tx, { account: "BANK", direction: "IN", type: entry.type, amount: entry.amount,
        ref: { type: "CashMovement", id: entry.id }, shiftId: shift.id, terminalId: shift.terminalId,
        storeId: shift.storeId, actorId: actor.id, note: input.note, category: input.category });
    }
    if (approval) await audit(tx, actor, "pos.petty_approved", "CashbookEntry", entry.id,
      { approverId: approval.user.id, amount: entry.amount });
    return entry;
  });
}

export function reverseCashMovement(actor: PosActor, id: string, input: ReverseInput) {
  requirePermission(actor, "pos.shift");
  return posTransaction(async tx => {
    const shift = await lockOpenShift(tx, actor, input.shiftId, input.terminalId, true);
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "CashbookEntry" WHERE id = ${id} AND "storeId" = ${shift.storeId} FOR UPDATE
    `;
    if (!locked) throw new PosError(404, "Cash movement not found");
    const original = await tx.cashbookEntry.findUniqueOrThrow({ where: { id } });
    if (original.account !== "CASH_DRAWER" || !original.shiftId || original.reversalOfId ||
      !movementTypes.some(type => type === original.type)) throw new PosError(404, "Cash movement not found");
    if (actor.role === "CASHIER" && (original.actorId !== actor.id || original.shiftId !== shift.id ||
      Date.now() - original.createdAt.getTime() > 5 * 60 * 1000)) {
      throw new PosError(403, "Manager required to reverse this cash movement");
    }
    if (await tx.cashbookEntry.findUnique({ where: { reversalOfId: id } })) throw new PosError(409, "Cash movement already reversed");
    if (original.direction === "IN") requireDrawerCash(shift, original.amount);
    else moneySum([shift.expectedCash, original.amount]);
    const related = original.type === "BANK_DEPOSIT" ? await tx.cashbookEntry.findMany({
      where: { refType: "CashMovement", refId: id, account: "BANK", type: "BANK_DEPOSIT" },
    }) : [];
    const reversals = [];
    for (const entry of [original, ...related]) {
      reversals.push(await postCash(tx, {
        account: entry.account, direction: entry.direction === "IN" ? "OUT" : "IN", type: entry.type,
        amount: entry.amount, category: entry.category ?? undefined, paidTo: entry.paidTo ?? undefined, note: input.reason,
        ref: { type: "CashMovementReversal", id }, reversalOfId: entry.id, actorId: actor.id,
        shiftId: shift.id, terminalId: shift.terminalId, storeId: shift.storeId,
      }));
    }
    await audit(tx, actor, "pos.cash_reverse", "CashbookEntry", id, { reason: input.reason, shiftId: shift.id });
    return reversals[0];
  });
}

export function listCashMovements(actor: PosActor, terminalId?: string) {
  requirePermission(actor, "pos.shift");
  return posTransaction(async tx => {
    const active = await tx.shift.findMany({
      where: { cashierId: actor.role === "CASHIER" || !terminalId ? actor.id : undefined, terminalId, status: "OPEN" },
      take: 2, select: { id: true },
    });
    if (active.length !== 1) throw new PosError(409, "Select one current open shift");
    const shift = await lockOpenShift(tx, actor, active[0].id, terminalId, true);
    const entries = await tx.cashbookEntry.findMany({
      where: { shiftId: shift.id, account: "CASH_DRAWER", type: { in: movementTypes } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return { shiftId: shift.id, expectedCash: shift.expectedCash, entries };
  });
}
