"use client";

import { useCallback, useEffect, useState } from "react";
import { computeChange } from "@/lib/billing/cash";
import { computeBill } from "@/lib/billing/totals";
import type { PrintableReceipt } from "@/lib/pos/usePrinter";
import { ApiError, posApi, type Approval, type RegisterReceipt, type Settings, type Shift, type Staff } from "./register";
import type { Checkout } from "./PaymentModal";
import { lineRate, type Bill } from "./usePosCart";

type Attempt = Checkout & {
  idempotencyKey: string;
  shiftId: string;
  terminalId: string;
  partyId?: string;
  lines: { productId: string; qtyMilli: number; barcodeId?: string; batchId?: string; unitPrice?: number; lineDiscount?: Bill["discount"] }[];
  billDiscount?: Bill["discount"];
};

export const checkoutKey = (billId: string) => "quickcart.pos.attempt." + billId;

export function hasPendingCheckout(id: string) {
  return Boolean(loadAttempt(checkoutKey(id)));
}

function loadAttempt(key: string): Attempt | null {
  try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; }
}

function buildOfflineReceipt(
  _localId: string,
  invoiceNumber: string,
  bill: Bill,
  attempt: Attempt,
  cashier?: Staff,
  settings?: Settings,
): RegisterReceipt {
  const computed = computeBill({
    lines: bill.lines.map(line => ({ ...lineRate(line), qtyMilli: line.qtyMilli, lineDiscount: line.lineDiscount })),
    billDiscount: bill.discount,
    roundOffMode: settings?.roundOffMode ?? "NONE",
  });
  const total = computed.payable + (attempt.shortChangeWriteOff ?? 0);
  const cashPayments = attempt.payments.filter(p => p.method === "CASH");
  const cashTendered = cashPayments.length ? cashPayments.reduce((sum, p) => sum + (p.tenderedAmount ?? p.amount), 0) : null;
  const changeGiven = cashPayments.length
    ? Math.max(0, cashPayments.reduce((sum, p) => sum + computeChange({ payable: p.amount, tendered: p.tenderedAmount ?? p.amount }).change, 0) - (attempt.shortChangeWriteOff ?? 0))
    : null;
  const dueAmount = attempt.payments.filter(p => p.method === "CREDIT").reduce((sum, p) => sum + p.amount, 0);

  return {
    orderId: _localId,
    orderNumber: invoiceNumber,
    billNo: invoiceNumber,
    storeName: settings?.storeName || "Semart",
    storeAddress: settings?.storeAddress ?? "",
    storePhone: settings?.storePhone ?? undefined,
    fssai: settings?.fssai ?? undefined,
    footerLines: settings?.footerLines,
    channel: "POS",
    cashierName: cashier?.name ?? "Cashier",
    customerName: bill.customer?.name ?? "Walk-in Customer",
    createdAt: new Date().toISOString(),
    subtotal: computed.subtotal,
    discount: computed.lineDiscountTotal + computed.billDiscount,
    roundOff: computed.roundOff + (attempt.shortChangeWriteOff ?? 0),
    total,
    dueAmount,
    paymentMethod: attempt.payments[0]?.method ?? "CASH",
    amountPaid: total - dueAmount,
    tendered: cashTendered ?? undefined,
    changeDue: changeGiven ?? undefined,
    items: bill.lines.map((line, i) => {
      const rate = lineRate(line);
      const lineTotal = computed.lines[i];
      return {
        name: line.product.name,
        quantity: Math.ceil(line.qtyMilli / 1000),
        qtyMilli: line.qtyMilli,
        unit: line.product.unit,
        uom: line.product.uom,
        price: rate.unitPrice,
        mrp: rate.mrp,
        total: lineTotal?.net ?? 0,
        amount: lineTotal?.gross ?? 0,
        net: lineTotal?.net ?? 0,
        discount: lineTotal?.lineDiscount ?? 0,
      };
    }),
    payments: attempt.payments.map(p => ({
      method: p.method,
      amount: p.amount,
      tendered: p.tenderedAmount ?? null,
      changeDue: p.method === "CASH" && p.tenderedAmount !== undefined
        ? Math.max(0, p.tenderedAmount - p.amount - (attempt.shortChangeWriteOff ?? 0))
        : null,
      reference: p.reference ?? null,
    })),
  };
}

export function useRegisterCheckout(
  bill: Bill,
  shift: Shift | null,
  context?: { online?: boolean | null; cashier?: Staff; settings?: Settings },
) {
  const key = checkoutKey(bill.id);
  const [pending, setPending] = useState<Attempt | null>(null);
  useEffect(() => { setPending(loadAttempt(key)); }, [key]);
  async function checkout(payment: Checkout, approval?: Approval) {
    const saved = loadAttempt(key) ?? pending;
    if (!shift && !saved) throw new Error("Open your shift before taking payment");
    const attempt: Attempt = saved ?? {
      ...payment, idempotencyKey: bill.id, shiftId: shift!.id, terminalId: shift!.terminalId, partyId: bill.customer?.id,
      lines: bill.lines.map(line => ({
        productId: line.product.id, qtyMilli: line.qtyMilli, batchId: line.batch?.id,
        barcodeId: line.barcode?.id, unitPrice: line.priceOverride, lineDiscount: line.lineDiscount,
      })),
      billDiscount: bill.discount,
    };
    localStorage.setItem(key, JSON.stringify(attempt));
    setPending(attempt);
    const offline = typeof window !== "undefined" ? window.quickcartDesktop?.offline : undefined;

    if (offline && context?.online === false) {
      const { localId, invoiceNumber } = await offline.queueSale({ ...attempt, approval });
      const receipt = buildOfflineReceipt(localId, invoiceNumber, bill, attempt, context.cashier, context.settings);
      localStorage.removeItem(key);
      localStorage.removeItem("quickcart.pos.tender." + bill.id);
      setPending(null);
      return { receipt, cash: attempt.payments.some(p => p.method === "CASH"), offlineSaved: true };
    }

    let receipt: RegisterReceipt;
    try {
      receipt = await posApi<RegisterReceipt>("sales", { ...attempt, approval });
    } catch (error) {
      if (offline && !(error instanceof ApiError)) {
        const { localId, invoiceNumber } = await offline.queueSale({ ...attempt, approval });
        const localReceipt = buildOfflineReceipt(localId, invoiceNumber, bill, attempt, context?.cashier, context?.settings);
        localStorage.removeItem(key);
        localStorage.removeItem("quickcart.pos.tender." + bill.id);
        setPending(null);
        return { receipt: localReceipt, cash: attempt.payments.some(p => p.method === "CASH"), offlineSaved: true };
      }
      // The request may have committed after a lost response. Keep its exact
      // ordered lines and tenders until the server can confirm the outcome.
      if (error instanceof ApiError && [400, 403, 404, 409, 422, 423, 429].includes(error.status) &&
          !/idempotency|processing/i.test(error.message)) {
        localStorage.removeItem(key);
        setPending(null);
      }
      throw error;
    }
    localStorage.removeItem(key);
    localStorage.removeItem("quickcart.pos.tender." + bill.id);
    setPending(null);
    return { receipt, cash: attempt.payments.some(payment => payment.method === "CASH"), offlineSaved: false };
  }
  return { pending: pending?.idempotencyKey === bill.id ? pending : null, checkout };
}

export function useReceiptPrinting(printer: {
  printReceipt: (receipt: PrintableReceipt) => Promise<{ success: boolean; status?: string; error?: string }>;
  selectedPrinter: string;
}, notify: (message: string) => void) {
  const { printReceipt, selectedPrinter } = printer;
  const print = useCallback(async (receipt: PrintableReceipt) => {
    const result = await printReceipt({ ...receipt, suppressDrawer: true });
    if (!result.success) throw new Error(result.error || "Print failed");
    if (result.status === "dialog-closed") notify("Print dialog closed. Check the receipt printer.");
  }, [printReceipt, notify]);

  const drawer = useCallback(async () => {
    const bridge = window.quickcartDesktop;
    if (!bridge?.openDrawer) return;
    const result = await bridge.openDrawer(selectedPrinter || undefined);
    if (!result.success) throw new Error(result.error || "Cash drawer did not open");
  }, [selectedPrinter]);
  return { print, drawer };
}
