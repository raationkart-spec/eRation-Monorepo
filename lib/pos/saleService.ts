import type { Payment, PaymentMethod, Prisma } from "@prisma/client";
import type { z } from "zod";
import { postCash } from "@/lib/accounts/cashbook";
import { postEntry } from "@/lib/accounts/partyLedger";
import { hasPermission } from "@/lib/auth/permissions";
import { applyShortChange, computeChange } from "@/lib/billing/cash";
import { allocateAmountByWeight, computeBill } from "@/lib/billing/totals";
import { nextNumber } from "@/lib/docs/series";
import { aggregateItemRequests, InvalidSaleQuantityError } from "@/lib/inventory/concurrency";
import { movePosStock } from "@/lib/inventory/ledger";
import { generateOrderNumber } from "@/lib/orderNumber";
import type { posOrderSchema, posSaleSchema } from "@/lib/schemas/pos";
import { computePosRequestHash, computeSaleRequestHash, getPosIdempotencyExpiry } from "./idempotency";
import { audit, lockOpenShift, moneySum, PosError, type PosActor, posTransaction, requirePermission, storeConfig } from "./operations";
import { POS_LIMITS, sanitizeCustomerName, sanitizeCustomerPhone, sanitizeNotes, sanitizeReference } from "./payload";
import { invoiceReceipt, orderHeader } from "./invoiceReceipt";
import { verifyStaffPin } from "./pin";
import { prepareSaleLines } from "./saleInventory";

type Sale = Omit<z.infer<typeof posSaleSchema>, "idempotencyKey">;
type LegacySale = z.infer<typeof posOrderSchema>;
type SaleInput = { sale: Sale } | { legacy: LegacySale };

export function tenderAccount(method: PaymentMethod) {
  switch (method) {
    case "CASH": return "CASH_DRAWER";
    case "UPI": return "UPI";
    case "CARD": return "BANK";
  }
}

export async function createSale(actor: PosActor, key: string, input: SaleInput) {
  requirePermission(actor, "pos.sale");
  const legacy = "legacy" in input ? input.legacy : null;
  const sale = "sale" in input ? input.sale : null;
  const { approval: priceApproval, offlineGrant: _grant, ...salePayload } = sale ?? {};
  let hash: string;
  try {
    hash = sale ? computeSaleRequestHash({ actorId: actor.id, sale: salePayload }) :
      computePosRequestHash(legacy!.items, { ...legacy!.payment, reference: legacy!.payment.reference ?? undefined }, {
        name: legacy!.customer?.name ?? undefined, phone: legacy!.customer?.phone ?? undefined,
      }, legacy!.notes);
  } catch (error) {
    if (error instanceof Error) throw new InvalidSaleQuantityError(error.message);
    throw error;
  }
  const savedKey = sale ? `sale|${actor.id}|${key}` : key;

  return posTransaction(async tx => {
    // Claim the key before taking any operational locks. A competing insert waits
    // for the winner to commit and reads its response in the following statement.
    const claimed = await tx.idempotencyKey.createMany({
      data: [{ key: savedKey, requestHash: hash, expiresAt: getPosIdempotencyExpiry() }],
      skipDuplicates: true,
    });
    if (!claimed.count) {
      const saved = await tx.idempotencyKey.findUniqueOrThrow({
        where: { key: savedKey }, include: { order: { select: { cashierId: true } } },
      });
      if ((saved.order && saved.order.cashierId !== actor.id) || (saved.requestHash && saved.requestHash !== hash)) {
        throw new PosError(409, "Idempotency key already used for a different checkout");
      }
      if (!saved.response) throw new PosError(409, "Checkout is already processing");
      return { data: saved.response, status: saved.statusCode, replay: true };
    }

    const active = legacy ? await tx.shift.findMany({
      where: { cashierId: actor.id, status: "OPEN" }, take: 2, select: { id: true, terminalId: true },
    }) : [];
    if (!sale && active.length !== 1) throw new PosError(409, "Open exactly one shift before using legacy checkout");
    const isOfflineSale = Boolean(sale?.offlineInvoiceNumber || sale?.isOffline);
    const OFFLINE_GRACE_MS = 5 * 60 * 1000;
    if (sale?.createdAtClient) {
      const clientTime = new Date(sale.createdAtClient).getTime();
      if (Number.isNaN(clientTime)) {
        throw new PosError(400, "Invalid createdAtClient timestamp");
      }
      if (clientTime > Date.now() + OFFLINE_GRACE_MS) {
        throw new PosError(400, "Offline sale timestamp cannot be in the future");
      }
    }
    const shift = await lockOpenShift(tx, actor, sale?.shiftId ?? active[0].id, sale?.terminalId ?? active[0].terminalId, false, isOfflineSale);
    const closedShift = shift.status === "CLOSED";
    if (closedShift) {
      if (!isOfflineSale || !sale?.createdAtClient || !shift.closedAt) {
        throw new PosError(409, "Cannot record sale into a closed shift without offline client timestamp");
      }
      const clientTime = new Date(sale.createdAtClient).getTime();
      if (clientTime < shift.openedAt.getTime() || clientTime > shift.closedAt.getTime() + OFFLINE_GRACE_MS) {
        throw new PosError(409, "Offline sale timestamp is outside the closed shift window");
      }
    }
    const { storeId, terminalId } = shift;
    const config = await storeConfig(tx, storeId);
    // ── Offline POS sale support ─────────────────────────────────────────
    const allowNegativeStock = Boolean(config?.allowNegativeStock || isOfflineSale);
    const rawLines = sale?.lines ?? aggregateItemRequests(legacy!.items);
    if (rawLines.reduce((sum, line) => sum + line.qtyMilli, 0) > POS_LIMITS.MAX_TOTAL_QUANTITY * 1000) {
      throw new PosError(400, "Order exceeds maximum total quantity");
    }
    const lines = await prepareSaleLines(tx, rawLines, storeId, { allowNegativeStock });
    const negativeLines = lines.filter(line => line.wentNegative);
    const hasNegativeStock = negativeLines.length > 0;
    const overrides = lines.filter(line => line.overridden);
    let priceApprovedBy: string | undefined;
    if (overrides.length && !hasPermission(actor, "pos.price_override")) {
      if (!priceApproval) requirePermission(actor, "pos.price_override");
      else priceApprovedBy = (await verifyStaffPin(priceApproval.approverId, priceApproval.pin, { managerOnly: true, actorId: actor.id })).user.id;
    }
    if (sale?.billDiscount || sale?.lines.some(line => line.lineDiscount) || sale?.shortChangeWriteOff) {
      requirePermission(actor, "pos.discount");
    }
    const bill = computeBill({ lines: lines.map(line => ({ ...line, ...line.billing })), billDiscount: sale?.billDiscount, roundOffMode: legacy ? "NONE" : config?.roundOffMode ?? "NONE" });
    moneySum([bill.subtotal]);
    const discount = bill.lineDiscountTotal + bill.billDiscount;
    const overrideDiscount = moneySum(overrides.map(line => line.overrideDiscount));
    if ((discount + overrideDiscount) * 100 > (bill.subtotal + overrideDiscount) * (config?.posMaxDiscountPercent ?? 20)) {
      throw new PosError(400, "Sale exceeds maximum discount percentage");
    }

    const payments: { method: PaymentMethod; amount: number; tenderedAmount?: number; reference?: string | null }[] =
      sale?.payments ?? [{ method: legacy!.payment.method, amount: bill.payable, tenderedAmount: legacy!.payment.tendered, reference: legacy!.payment.reference }];
    if (moneySum(payments.map(p => p.amount)) !== bill.payable) throw new PosError(400, "Payments must equal the computed total");

    let shortChange = sale?.shortChangeWriteOff ?? 0;
    const cashCount = payments.filter(p => p.method === "CASH").length;
    if (shortChange && cashCount !== 1) throw new PosError(400, "Short change requires exactly one cash tender");
    const paymentRows = payments.map(p => {
      const cash = p.method === "CASH";
      if (cash && p.tenderedAmount === undefined) throw new PosError(400, "CASH payment requires tendered amount");
      const change = cash ? computeChange({ payable: p.amount, tendered: p.tenderedAmount! }).change : 0;
      if (cash && shortChange) {
        shortChange = applyShortChange({ change, giveAmount: change - shortChange, maxWriteOff: config?.shortChangeMaxWriteOff ?? 500 });
      }
      return {
        method: p.method, amount: p.amount + (cash ? shortChange : 0), recordedById: actor.id,
        tenderedAmount: cash ? p.tenderedAmount : null,
        changeAmount: cash ? change - shortChange : null,
        reference: sanitizeReference(p.reference),
        notes: sanitizeNotes(sale?.notes ?? legacy?.notes),
      };
    });
    const total = moneySum([bill.payable, shortChange]);
    const cashTendered = cashCount ? moneySum(paymentRows.map(p => p.tenderedAmount ?? 0)) : null;
    const changeGiven = cashCount ? moneySum(paymentRows.map(p => p.changeAmount ?? 0)) : null;
    moneySum([shift.expectedCash, ...paymentRows.filter(p => p.method === "CASH").map(p => p.amount)]);
    const dueAmount = moneySum(paymentRows.filter(p => p.method === "CREDIT").map(p => p.amount));
    if (dueAmount) requirePermission(actor, "pos.credit_sale");
    const party = sale?.partyId ? await tx.party.findUnique({ where: { id: sale.partyId } }) : null;
    if ((sale?.partyId && (!party || party.type === "SUPPLIER")) || (dueAmount && !party)) {
      throw new PosError(400, "A valid customer party is required");
    }

    // Allocate the final adjustment across line nets so returning all lines
    // refunds exactly the amount retained, even for rounded bills.
    const linePayables = allocateAmountByWeight(total, bill.lines.map(line => line.net));
    const finalRound = bill.roundOff + shortChange;
    const items = lines.flatMap((line, index) => {
      const amounts = bill.lines[index];
      const { allocations, product, unitPrice, mrp, barcodeId } = line;
      const grossLots = allocateAmountByWeight(amounts.gross, allocations.map(lot => lot.qtyMilli));
      const discountLots = allocateAmountByWeight(amounts.lineDiscount, grossLots);
      const lineNets = grossLots.map((gross, i) => gross - discountLots[i]);
      const billDiscountLots = allocateAmountByWeight(amounts.billDiscount, lineNets);
      const netLots = allocateAmountByWeight(linePayables[index], lineNets.map((net, i) => net - billDiscountLots[i]));
      return allocations.map((lot, i) => ({
        ...lot, productId: product.id, barcodeId, name: product.name, unit: product.unit, uom: product.uom,
        emoji: product.emoji, price: unitPrice, mrp, costAtSale: product.avgCost ?? product.costPrice,
        qtyStepMilli: product.isLoose ? product.qtyStepMilli : 1000,
        quantity: Math.ceil(lot.qtyMilli / 1000), subtotal: grossLots[i], discount: discountLots[i],
        billDiscount: billDiscountLots[i], netAtSale: netLots[i],
      }));
    });

    const orderNumber = await generateOrderNumber(tx, "POS");
    // ── Offline POS invoice block validation ─────────────────────────────
    let invoiceNumber: string;
    if (sale?.offlineInvoiceNumber) {
      const match = /^([A-Z0-9]{1,3})\/(\d{2}-\d{2})\/(\d{6})$/.exec(sale.offlineInvoiceNumber);
      if (!match) {
        throw new PosError(409, "Invalid offline invoice number format");
      }
      const [, prefix, fy, seqStr] = match;
      const seq = Number(seqStr);
      const block = await tx.terminalInvoiceBlock.findFirst({
        where: { terminalId, prefix, fy, start: { lte: seq }, end: { gte: seq } },
        select: { start: true, createdAt: true },
      });
      if (!block) throw new PosError(409, "Offline invoice number is outside terminal's reserved block");
      if (closedShift) {
        const reservedAt = block.createdAt.getTime();
        if (reservedAt < shift.openedAt.getTime() || (shift.closedAt && reservedAt > shift.closedAt.getTime())) {
          throw new PosError(409, "Offline invoice block was not reserved while this shift was open");
        }
      }
      const existingInvoice = await tx.order.findUnique({
        where: { invoiceNumber: sale.offlineInvoiceNumber },
        select: { id: true },
      });
      if (existingInvoice) {
        throw new PosError(409, "Offline invoice number has already been used");
      }
      await tx.terminal.updateMany({
        where: { id: terminalId, offlineBlockStart: block.start, offlineBlockPrefix: prefix,
          offlineBlockFy: fy, offlineBlockNext: { lte: seq } },
        data: { offlineBlockNext: seq + 1 },
      });
      invoiceNumber = sale.offlineInvoiceNumber;
    } else {
      invoiceNumber = await nextNumber(tx, "POS", { storeId });
    }

    // ── POS Loyalty (P5-7) ────────────────────────────────────────────────
    const tokensEarned = config?.posLoyaltyEnabled && party?.userId
      ? Math.floor(bill.subtotal / 1000)
      : 0;

    const order = await tx.order.create({
      data: {
        orderNumber, invoiceNumber, partyId: party?.id, cashierId: actor.id, storeId, terminalId, shiftId: shift.id,
        cashTendered, changeGiven, dueAmount, channel: "POS", status: "DELIVERED",
        paymentMethod: paymentRows[0]?.method ?? "OTHER", paymentStatus: "COLLECTED",
        customerName: party?.name ?? sanitizeCustomerName(legacy?.customer?.name),
        customerPhone: party?.phone ?? sanitizeCustomerPhone(legacy?.customer?.phone),
        addressLine: "Counter Sale", subtotal: bill.subtotal, deliveryFee: 0, discount,
        billDiscount: bill.billDiscount, roundOff: finalRound, tokensEarned, total,
        notes: sanitizeNotes(sale?.notes ?? legacy?.notes), deliveredAt: new Date(),
        isOffline: isOfflineSale,
        createdAtClient: sale?.createdAtClient ? new Date(sale.createdAtClient) : null,
        hasNegativeStock,
        items: { create: items },
        statusHistory: { create: { status: "DELIVERED", actorId: actor.id, note: "POS sale completed" } },
      },
      include: { items: true },
    });
    if (tokensEarned > 0 && party?.userId) {
      await tx.user.update({
        where: { id: party.userId },
        data: { tokenBalance: { increment: tokensEarned } },
      });
    }
    for (const item of items) {
      await movePosStock(tx, { productId: item.productId, batchId: item.batchId, deltaMilli: -item.qtyMilli,
        type: "SALE_POS", referenceId: order.id, actorId: actor.id });
    }
    const recorded: Payment[] = [];
    for (const p of paymentRows) {
      recorded.push(await tx.payment.create({ data: { ...p, orderId: order.id } }));
      const account = tenderAccount(p.method);
      if (account && p.amount) await postCash(tx, {
        account, direction: "IN", type: "SALE", amount: p.amount, storeId, shiftId: shift.id, terminalId, closedShift,
        ref: { type: "Order", id: order.id }, actorId: actor.id,
      });
    }
    let khataBalance = party?.balance ?? null;
    if (party && dueAmount) {
      const [locked] = await tx.$queryRaw<{ balance: number; creditLimit: number | null }[]>`
        SELECT "balance", "creditLimit" FROM "Party" WHERE "id" = ${party.id} FOR UPDATE
      `;
      moneySum([locked.balance, dueAmount]);
      const over = locked.creditLimit !== null && locked.balance + dueAmount > locked.creditLimit;
      if (over && !isOfflineSale && !hasPermission(actor, "pos.credit_override")) throw new PosError(409, "Party credit limit exceeded");
      const entry = await postEntry(tx, { partyId: party.id, type: "SALE", debit: dueAmount, allowOverLimit: over,
        ref: { type: "Order", id: order.id }, actorId: actor.id });
      khataBalance = entry.balanceAfter;
      if (over) {
        await audit(
          tx,
          actor,
          isOfflineSale ? "pos.offline_credit_warning" : "pos.credit_override",
          "Order",
          order.id,
          { partyId: party.id, balance: khataBalance, creditLimit: locked.creditLimit, isOffline: isOfflineSale },
          locked,
        );
      }
    }
    if (closedShift) {
      await audit(tx, actor, "pos.offline_closed_shift", "Order", order.id, {
        invoiceNumber, shiftId: shift.id, closedAt: shift.closedAt?.toISOString() ?? null,
        createdAtClient: sale?.createdAtClient ?? null,
        cashAmount: paymentRows.filter(payment => payment.method === "CASH").reduce((sum, payment) => sum + payment.amount, 0),
      });
    }
    if (hasNegativeStock) {
      await audit(tx, actor, "pos.negative_stock", "Order", order.id, {
        invoiceNumber,
        isOffline: isOfflineSale,
        lines: negativeLines.map(line => ({
          productId: line.productId,
          qtyMilli: line.qtyMilli,
          stockAfterMilli: line.product.stockMilli,
        })),
      });
    }
    for (const line of overrides) {
      await audit(tx, actor, "pos.price_override", "Order", order.id,
        { productId: line.productId, unitPrice: line.unitPrice, ...(priceApprovedBy && { approvedById: priceApprovedBy }) }, {
          unitPrice: line.catalog.unitPrice, pricePerQtyMilli: line.catalog.pricePerQtyMilli,
        });
    }
    if (shortChange) await audit(tx, actor, "pos.short_change", "Order", order.id,
      { shortChangeWriteOff: shortChange, changeGiven, roundOff: finalRound });

    const header = orderHeader(order);
    const receipt = invoiceReceipt(order, recorded, config, actor.name, khataBalance);
    const data = JSON.parse(JSON.stringify(legacy ? {
      success: true, order: header, payment: { ...receipt.payments[0],
        tendered: receipt.tendered, changeDue: receipt.changeDue,
      },
      receipt: { ...receipt, orderNumber: order.orderNumber },
    } : receipt)) as Prisma.InputJsonObject;
    await tx.idempotencyKey.update({ where: { key: savedKey }, data: { orderId: order.id, response: data, statusCode: 201 } });
    return { data, status: 201, replay: false };
  });
}
