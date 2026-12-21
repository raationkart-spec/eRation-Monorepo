import { CashbookAccount } from "@prisma/client";
import { z } from "zod";
import { getCashflow } from "@/lib/accounts/cashbook";
import type { ReportDefinition, ReportRow } from "../types";

const ACCOUNT_LABELS: Record<string, string> = {
  COMBINED: "Combined (All Accounts)",
  [CashbookAccount.CASH_DRAWER]: "Cash Drawer",
  [CashbookAccount.UPI]: "UPI",
  [CashbookAccount.BANK]: "Bank",
  [CashbookAccount.OWNER]: "Owner",
};

const TYPE_LABELS: Record<string, string> = {
  SALE: "Sales",
  SALE_REFUND: "Sale refunds",
  PETTY_PAYOUT: "Petty payouts",
  EXPENSE: "Expenses",
  PURCHASE_PAYMENT: "Purchase payments",
  SUPPLIER_PAYMENT: "Supplier payments",
  KHATA_COLLECTION: "Khata collections",
  RIDER_COD_DEPOSIT: "Rider COD deposits",
  CASH_IN: "Cash in / Float top-up",
  OWNER_WITHDRAWAL: "Owner withdrawals",
  BANK_DEPOSIT: "Bank deposits",
  OPENING: "Opening entries",
  ADJUSTMENT: "Adjustments",
};

/**
 * P4-0: Cashflow statement for a date range.
 * Reuses `getCashflow` from `lib/accounts/cashbook.ts`.
 */
export const cashflowStatement: ReportDefinition<Record<string, never>> = {
  id: "cashflow-statement",
  title: "Cashflow statement",
  description: "Opening balance, inflows by type, outflows by type & petty category, and closing balance per account.",
  group: "Money",
  paramsSchema: z.object({}),
  viewer: "statement",
  noTotals: true,
  columns: [
    { key: "accountLabel", label: "Account", type: "text" },
    { key: "section", label: "Section", type: "text" },
    { key: "label", label: "Particulars", type: "text" },
    { key: "amount", label: "Amount", type: "money" },
  ],
  async run(_db, p) {
    const { accounts, combined } = await getCashflow({
      from: p.start,
      to: p.endExclusive,
    });

    const rows: ReportRow[] = [];
    const entries: [string, typeof combined][] = [
      ["COMBINED", combined],
      [CashbookAccount.CASH_DRAWER, accounts[CashbookAccount.CASH_DRAWER]],
      [CashbookAccount.UPI, accounts[CashbookAccount.UPI]],
      [CashbookAccount.BANK, accounts[CashbookAccount.BANK]],
      [CashbookAccount.OWNER, accounts[CashbookAccount.OWNER]],
    ];

    for (const [acctKey, flow] of entries) {
      const accountLabel = ACCOUNT_LABELS[acctKey] ?? acctKey;
      rows.push({
        account: acctKey,
        accountLabel,
        section: "Opening",
        label: "Opening balance",
        amount: flow.opening,
      });

      let inflowTotal = 0;
      for (const [t, amt] of Object.entries(flow.inflowsByType)) {
        const val = Number(amt ?? 0);
        if (val === 0) continue;
        inflowTotal += val;
        rows.push({
          account: acctKey,
          accountLabel,
          section: "Inflows",
          label: TYPE_LABELS[t] ?? t,
          amount: val,
        });
      }
      rows.push({
        account: acctKey,
        accountLabel,
        section: "Inflows",
        label: "Total inflows",
        amount: inflowTotal,
        isSubtotal: 1,
      });

      let outflowTotal = 0;
      for (const [t, amt] of Object.entries(flow.outflowsByType)) {
        const val = Number(amt ?? 0);
        if (val === 0) continue;
        outflowTotal += val;
        rows.push({
          account: acctKey,
          accountLabel,
          section: "Outflows",
          label: TYPE_LABELS[t] ?? t,
          amount: val,
        });
      }
      rows.push({
        account: acctKey,
        accountLabel,
        section: "Outflows",
        label: "Total outflows",
        amount: outflowTotal,
        isSubtotal: 1,
      });

      for (const [cat, amt] of Object.entries(flow.outflowsByCategory)) {
        const val = Number(amt ?? 0);
        if (val === 0) continue;
        rows.push({
          account: acctKey,
          accountLabel,
          section: "Outflows by Category",
          label: cat,
          amount: val,
        });
      }

      rows.push({
        account: acctKey,
        accountLabel,
        section: "Closing",
        label: "Closing balance",
        amount: flow.closing,
        isSubtotal: 1,
      });
    }

    return rows;
  },
};
