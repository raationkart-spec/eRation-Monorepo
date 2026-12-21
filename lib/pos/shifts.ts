import type { Shift } from "@prisma/client";
import type { z } from "zod";
import { postCash } from "@/lib/accounts/cashbook";
import { DEFAULT_DENOMINATIONS_RUPEES } from "@/lib/billing/cash";
import type { closeShiftSchema, openShiftSchema } from "@/lib/schemas/pos";
import { lockOpenShift, moneySum, PosError, type PosActor, type Tx, posTransaction, requirePermission, storeConfig } from "./operations";

function countNotes(notes: { denom: number; count: number }[], allowed: readonly number[]) {
  if (new Set(notes.map(note => note.denom)).size !== notes.length || notes.some(note => !allowed.includes(note.denom))) {
    throw new PosError(400, "Use distinct configured denominations");
  }
  return moneySum(notes.map(note => note.denom * 100 * note.count));
}

export function openShift(actor: PosActor, input: z.infer<typeof openShiftSchema>) {
  requirePermission(actor, "pos.shift");
  return posTransaction(async tx => {
    const terminal = await tx.terminal.findFirst({ where: { id: input.terminalId, pairingCodeHash: null } });
    if (!terminal) throw new PosError(404, "Paired terminal not found");
    const config = await storeConfig(tx, terminal.storeId);
    if (input.denominations && countNotes(input.denominations, config?.cashDenominations ?? DEFAULT_DENOMINATIONS_RUPEES) !== input.openingFloat) {
      throw new PosError(400, "Opening denominations must match the opening float");
    }
    const shift = await tx.shift.create({ data: {
      terminalId: terminal.id, storeId: terminal.storeId, cashierId: actor.id,
      openingFloat: input.openingFloat, denominations: input.denominations,
    } });
    if (input.openingFloat) {
      await postCash(tx, { account: "CASH_DRAWER", direction: "IN", type: "OPENING", amount: input.openingFloat,
        storeId: shift.storeId, shiftId: shift.id, terminalId: terminal.id, actorId: actor.id,
        ref: { type: "Shift", id: shift.id } });
    }
    return { ...shift, expectedCash: input.openingFloat };
  });
}

export function closeShift(actor: PosActor, input: z.infer<typeof closeShiftSchema>) {
  requirePermission(actor, "pos.shift");
  return posTransaction(async tx => {
    const shift = await lockOpenShift(tx, actor, input.shiftId, input.terminalId, true);
    const config = await storeConfig(tx, shift.storeId);
    const countedCash = countNotes(input.countedCash, config?.cashDenominations ?? DEFAULT_DENOMINATIONS_RUPEES);
    const snapshot = {
      ...shift, countedCash, variance: countedCash - shift.expectedCash,
      closedAt: new Date(), status: "CLOSED" as const,
    };
    const zReport = await buildShiftReport(tx, snapshot, "Z");
    return tx.shift.update({ where: { id: shift.id }, data: {
      countedCash, variance: snapshot.variance, closedAt: snapshot.closedAt,
      countedDenominations: input.countedCash, status: "CLOSED", zReport,
    } });
  });
}

export async function buildShiftReport(tx: Tx, shift: Shift, reportType: "X" | "Z") {
  const orders = await tx.order.findMany({
    where: { shiftId: shift.id, channel: "POS" },
    select: {
      type: true, status: true, discount: true, billDiscount: true, roundOff: true,
      payments: { select: { amount: true, method: true, reversalOfId: true } },
      items: { select: { productId: true, name: true, qtyMilli: true, netAtSale: true, subtotal: true } },
    },
  });
  const cashbook = await tx.cashbookEntry.findMany({
    where: {
      shiftId: shift.id,
      account: "CASH_DRAWER",
      type: {
        in: [
          "PETTY_PAYOUT",
          "KHATA_COLLECTION",
          "CASH_IN",
          "BANK_DEPOSIT",
          "OWNER_WITHDRAWAL",
          "EXPENSE",
          "RIDER_COD_DEPOSIT",
        ],
      },
    },
    select: { type: true, category: true, direction: true, amount: true },
  });
  const counts = { sales: 0, returns: 0, voids: 0 };
  const salesByTender = { CASH: 0, UPI: 0, CARD: 0, CREDIT: 0, OTHER: 0 };
  const refundsByTender = { ...salesByTender };
  const discount = { total: 0, roundOff: 0 };
  const items = new Map<string, { productId: string | null; name: string; qtyMilli: number; amount: number }>();
  for (const order of orders) {
    if (order.status === "CANCELLED") {
      if (order.type === "SALE") counts.voids++;
      continue;
    }
    const isReturn = order.type === "SALE_RETURN";
    if (isReturn) counts.returns++;
    else {
      counts.sales++;
      discount.total += order.discount + order.billDiscount;
      discount.roundOff += order.roundOff;
    }
    const byTender = isReturn ? refundsByTender : salesByTender;
    for (const p of order.payments) {
      if (p.reversalOfId) continue;
      const method = p.method === "CASH" || p.method === "UPI" || p.method === "CARD" || p.method === "CREDIT" ? p.method : "OTHER";
      byTender[method] += p.amount;
    }
    for (const line of order.items) {
      const key = line.productId ?? line.name;
      const item = items.get(key) ?? { productId: line.productId, name: line.name, qtyMilli: 0, amount: 0 };
      const sign = isReturn ? -1 : 1;
      item.qtyMilli += sign * line.qtyMilli;
      item.amount += sign * (line.netAtSale ?? line.subtotal);
      items.set(key, item);
    }
  }
  const pettyByCategory = new Map<string, number>();
  let khataCollected = 0;
  let cashIn = 0;
  let bankDeposits = 0;
  let ownerWithdrawals = 0;
  let expenses = 0;
  let riderCodDeposits = 0;
  for (const entry of cashbook) {
    const signed = entry.direction === "IN" ? entry.amount : -entry.amount;
    if (entry.type === "KHATA_COLLECTION") khataCollected += signed;
    else if (entry.type === "CASH_IN") cashIn += signed;
    else if (entry.type === "BANK_DEPOSIT") bankDeposits -= signed;
    else if (entry.type === "OWNER_WITHDRAWAL") ownerWithdrawals -= signed;
    else if (entry.type === "EXPENSE") expenses -= signed;
    else if (entry.type === "RIDER_COD_DEPOSIT") riderCodDeposits += signed;
    else {
      const category = entry.category ?? "misc";
      pettyByCategory.set(category, (pettyByCategory.get(category) ?? 0) - signed);
    }
  }
  return {
    type: reportType, shiftId: shift.id, terminalId: shift.terminalId, cashierId: shift.cashierId,
    openedAt: shift.openedAt.toISOString(), closedAt: shift.closedAt?.toISOString() ?? null,
    openingFloat: shift.openingFloat, expectedCash: shift.expectedCash, countedCash: shift.countedCash,
    variance: shift.variance, counts, salesByTender, refundsByTender,
    totalsByTender: {
      CASH: salesByTender.CASH - refundsByTender.CASH, UPI: salesByTender.UPI - refundsByTender.UPI,
      CARD: salesByTender.CARD - refundsByTender.CARD, CREDIT: salesByTender.CREDIT - refundsByTender.CREDIT,
      OTHER: salesByTender.OTHER - refundsByTender.OTHER,
    },
    discountTotal: discount.total, roundOffTotal: discount.roundOff,
    pettyByCategory: Object.fromEntries([...pettyByCategory].filter(([, amount]) => amount !== 0)),
    khataCollected, cashIn, bankDeposits, ownerWithdrawals, expenses, riderCodDeposits,
    topItems: [...items.values()].filter(item => item.qtyMilli > 0)
      .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name)).slice(0, 10),
  };
}

export function readShiftReport(actor: PosActor, id: string, type: "X" | "Z") {
  requirePermission(actor, "pos.shift");
  return posTransaction(async tx => {
    const [shift] = await tx.$queryRaw<Shift[]>`SELECT * FROM "Shift" WHERE id = ${id} FOR SHARE`;
    if (!shift) throw new PosError(404, "Shift not found");
    if (actor.role === "CASHIER" && shift.cashierId !== actor.id) throw new PosError(403, "Shift belongs to another cashier");
    if (type === "Z") {
      if (!shift.zReport) throw new PosError(409, "Z report is available after shift close");
      return shift.zReport;
    }
    return buildShiftReport(tx, shift, "X");
  });
}
