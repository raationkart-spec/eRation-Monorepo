"use client";

import { useCallback, useEffect, useState } from "react";
import type { PrintableReceipt } from "@/lib/pos/usePrinter";
import { ApiError, posApi, type Approval, type RegisterReceipt, type Shift } from "./register";
import type { Checkout } from "./PaymentModal";
import type { Bill } from "./usePosCart";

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

export function useRegisterCheckout(bill: Bill, shift: Shift | null) {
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
    let receipt: RegisterReceipt;
    try {
      receipt = await posApi<RegisterReceipt>("sales", { ...attempt, approval });
    } catch (error) {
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
    return { receipt, cash: attempt.payments.some(payment => payment.method === "CASH") };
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
