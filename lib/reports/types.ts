import type { ZodType } from "zod";

export type ColumnType = "text" | "money" | "qty" | "int" | "pct" | "date";

export interface ReportColumn {
  key: string;
  label: string;
  type: ColumnType;
  align?: "left" | "right" | "center";
  /** 'sum' adds the column up; a function computes the total from all rows (e.g. weighted average). */
  total?: "sum" | ((rows: ReportRow[]) => number);
  /** Optional fixed unit label for `qty` columns (e.g. "pcs"). */
  uom?: string;
}

export type ReportRow = Record<string, string | number | null>;

/** Minimal db surface reports need; PrismaClient and transaction clients satisfy it. */
export interface ReportDb {
  $queryRaw<T = unknown>(query: TemplateStringsArray | import("@prisma/client").Prisma.Sql, ...values: unknown[]): Promise<T>;
}

/** Base params every report receives, already validated and converted. */
export interface BaseReportParams {
  /** Inclusive IST dates, "YYYY-MM-DD". */
  from: string;
  to: string;
  /** UTC bounds: start <= t < endExclusive. */
  start: Date;
  endExclusive: Date;
}

export interface ReportFilterDef {
  key: string;
  label: string;
  type: "select" | "text";
  options?: { value: string; label: string }[];
  placeholder?: string;
}

export type ReportGroup = "Sales" | "Stock" | "Money" | "Parties";

export interface ReportDefinition<P = Record<string, unknown>> {
  id: string;
  title: string;
  description: string;
  group: ReportGroup;
  /** Zod schema for the *extra* (filter) params; date range is handled by the framework. */
  paramsSchema: ZodType<P>;
  filters?: ReportFilterDef[];
  columns: ReportColumn[];
  /** 'heatmap' renders dow x hour grid; 'statement' renders grouped sections and subtotals. */
  viewer?: "table" | "heatmap" | "statement";
  /** Permission hook for later (e.g. "reports.cashbook"); checked by the API when a permission system exists. */
  requiredPermission?: string;
  /** Roles allowed (default ADMIN, MANAGER). */
  roles?: ("ADMIN" | "MANAGER")[];
  /** Hide totals row (e.g. heatmap). */
  noTotals?: boolean;
  run(db: ReportDb, params: BaseReportParams & P): Promise<ReportRow[]>;
}

export interface ReportResult {
  id: string;
  title: string;
  from: string;
  to: string;
  columns: Omit<ReportColumn, "total">[];
  rows: ReportRow[];
  totals: ReportRow | null;
  generatedAt: string;
}
