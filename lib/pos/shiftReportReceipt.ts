import type { ReceiptModelInput } from "./receiptModel";

export type ShiftReport = {
  type: "X" | "Z"; shiftId: string; openedAt: string; closedAt: string | null;
  openingFloat: number; expectedCash: number; countedCash: number | null; variance: number | null;
  counts: { sales: number; returns: number; voids: number };
  totalsByTender: Record<string, number>; pettyByCategory: Record<string, number>;
  discountTotal: number; roundOffTotal: number; khataCollected: number;
  cashIn?: number; bankDeposits?: number; ownerWithdrawals?: number; expenses?: number; riderCodDeposits?: number;
  topItems: { productId: string; name: string; qtyMilli: number; amount: number }[];
};

const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const rupees = (paise: number) => currency.format(paise / 100);

export function buildShiftReportReceipt(report: ShiftReport, terminal: string, cashier: string): ReceiptModelInput {
  return {
    orderNumber: `${report.type}-${report.shiftId}`,
    storeName: terminal,
    report: {
      title: `${report.type} REPORT`,
      rows: [
        ["Cashier", cashier], ["Opened", new Date(report.openedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })],
        ...(report.closedAt ? [["Closed", new Date(report.closedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })]] as [string, string][] : []),
        ["Opening float", rupees(report.openingFloat)], ["Expected cash", rupees(report.expectedCash)],
        ...(report.countedCash == null ? [] : [["Counted cash", rupees(report.countedCash)], ["Variance", rupees(report.variance ?? 0)]] as [string, string][]),
        ["Sales / Returns / Voids", `${report.counts.sales} / ${report.counts.returns} / ${report.counts.voids}`],
        ...Object.entries(report.totalsByTender).map(([label, total]): [string, string] => [label, rupees(total)]),
        ["Discounts", rupees(report.discountTotal)], ["Round-off", rupees(report.roundOffTotal)],
        ["Khata collected", rupees(report.khataCollected)],
        ...(report.cashIn ? [["Cash in", rupees(report.cashIn)]] as [string, string][] : []),
        ...(report.riderCodDeposits ? [["Rider COD deposits", rupees(report.riderCodDeposits)]] as [string, string][] : []),
        ...(report.bankDeposits ? [["Bank deposits", rupees(report.bankDeposits)]] as [string, string][] : []),
        ...(report.ownerWithdrawals ? [["Owner withdrawals", rupees(report.ownerWithdrawals)]] as [string, string][] : []),
        ...(report.expenses ? [["Expenses", rupees(report.expenses)]] as [string, string][] : []),
        ...Object.entries(report.pettyByCategory).map(([label, total]): [string, string] => [`Petty · ${label}`, rupees(total)]),
        ...report.topItems.map((item): [string, string] => [`${item.name} × ${item.qtyMilli / 1000}`, rupees(item.amount)]),
      ],
    },
  };
}
