import type { ReportDefinition } from "./types";
import { salesSummary } from "./definitions/sales-summary";
import { itemSales } from "./definitions/item-sales";
import { categorySales } from "./definitions/category-sales";
import { paymentModes } from "./definitions/payment-modes";
import { hourlyHeatmap } from "./definitions/hourly-heatmap";
import { cashBook } from "./definitions/cash-book";
import { cashflowStatement } from "./definitions/cashflow-statement";
import { dayBook } from "./definitions/day-book";
import { stockSummary } from "./definitions/stock-summary";
import { stockLedger } from "./definitions/stock-ledger";
import { negativeStock } from "./definitions/negative-stock";
import { partyAgeing } from "./definitions/party-ageing";
import { expensePetty } from "./definitions/expense-petty";
import { monthlyPnl } from "./definitions/monthly-pnl";
import { riderCod } from "./definitions/rider-cod";

// To add a report: create a definition under ./definitions and list it here.
const all: ReportDefinition<any>[] = [
  salesSummary,
  dayBook,
  itemSales,
  categorySales,
  hourlyHeatmap,
  cashBook,
  cashflowStatement,
  expensePetty,
  monthlyPnl,
  paymentModes,
  stockSummary,
  stockLedger,
  negativeStock,
  partyAgeing,
  riderCod,
];

export const REPORTS: Record<string, ReportDefinition<any>> = Object.fromEntries(all.map((r) => [r.id, r]));

export const getReport = (id: string): ReportDefinition<any> | undefined =>
  Object.prototype.hasOwnProperty.call(REPORTS, id) ? REPORTS[id] : undefined;

export const listReports = () => all;
