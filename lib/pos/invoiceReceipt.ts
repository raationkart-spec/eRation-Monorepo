import type { Order, OrderItem, Payment, StoreConfig } from "@prisma/client";
import { computeLine } from "@/lib/billing/totals";
import type { ReceiptModelInput } from "./receiptModel";

function receiptPayment(payment: Payment) {
  return {
    id: payment.id, method: payment.method, amount: payment.amount,
    tendered: payment.tenderedAmount, changeDue: payment.changeAmount,
    reference: payment.reference, paidAt: payment.paidAt.toISOString(),
  };
}

export function orderHeader(order: Order) {
  const { id, orderNumber, invoiceNumber, channel, status, paymentMethod, paymentStatus, subtotal, total,
    createdAt, customerName, customerPhone, dueAmount, roundOff, billDiscount, discount,
    cashTendered, changeGiven, shiftId, terminalId, partyId } = order;
  return {
    id, orderNumber, invoiceNumber, channel, status, paymentMethod, paymentStatus, subtotal, total,
    createdAt: createdAt.toISOString(), customerName, customerPhone, dueAmount, roundOff, billDiscount,
    discount, cashTendered, changeGiven, shiftId, terminalId, partyId,
  };
}

export function invoiceReceipt(
  order: Order & { items: OrderItem[] },
  recorded: Payment[],
  config: StoreConfig | null,
  cashierName: string | null | undefined,
  khataBalance: number | null | undefined,
) {
  const number = order.invoiceNumber ?? order.orderNumber;
  const voided = order.status === "CANCELLED";
  const footerLines = [config?.receiptFooter, config?.receiptTerms].filter((line): line is string => Boolean(line));
  if (voided) footerLines.unshift("VOIDED");
  // MRP savings are presentation data. The charged amount comes from the stored order.
  const mrpTotal = order.items.reduce((sum, item) => sum + computeLine({ unitPrice: item.mrp, qtyMilli: item.qtyMilli }).gross, 0);
  return {
    ...orderHeader(order), orderId: order.id, billNo: number, orderNumber: number, voided,
    storeName: config?.legalName || config?.storeName || "QuickCart", storeAddress: config?.address ?? "",
    storePhone: config?.phone ?? "", fssai: config?.fssaiNumber ?? "", footerLines,
    cashierName: cashierName ?? "Cashier", khataBalance: khataBalance ?? null,
    mrpSavings: Math.max(0, mrpTotal - order.total),
    items: order.items.map(item => ({
      id: item.id, productId: item.productId, batchId: item.batchId, barcodeId: item.barcodeId,
      name: item.name, qtyMilli: item.qtyMilli, quantity: item.qtyMilli / 1000, unit: item.unit,
      price: item.price, uom: item.uom ?? undefined, mrp: item.mrp,
      total: item.subtotal, amount: item.subtotal, discount: item.discount, billDiscount: item.billDiscount, net: item.netAtSale,
      qtyStepMilli: item.qtyStepMilli,
    })),
    payments: recorded.filter(payment => !payment.reversalOfId).map(receiptPayment),
    amountPaid: order.total - order.dueAmount,
    tendered: order.cashTendered ?? order.total - order.dueAmount, changeDue: order.changeGiven ?? 0,
    reference: recorded[0]?.reference ?? null,
  } satisfies ReceiptModelInput & Record<string, unknown>;
}
