import type { ReportDefinition } from "./types";
import { salesSummary } from "./definitions/sales-summary";
import { itemSales } from "./definitions/item-sales";
import { categorySales } from "./definitions/category-sales";
import { paymentModes } from "./definitions/payment-modes";
import { hourlyHeatmap } from "./definitions/hourly-heatmap";

// To add a report: create a definition under ./definitions and list it here.
const all: ReportDefinition<any>[] = [salesSummary, itemSales, categorySales, paymentModes, hourlyHeatmap];

export const REPORTS: Record<string, ReportDefinition<any>> = Object.fromEntries(all.map((r) => [r.id, r]));

export const getReport = (id: string): ReportDefinition<any> | undefined =>
  Object.prototype.hasOwnProperty.call(REPORTS, id) ? REPORTS[id] : undefined;

export const listReports = () => all;
