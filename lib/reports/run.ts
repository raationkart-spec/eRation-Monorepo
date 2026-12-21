import { z } from "zod";
import type { BaseReportParams, ReportDb, ReportDefinition, ReportResult } from "./types";
import { computeTotals } from "./totals";
import { RANGE_PRESETS, daysInRange, isValidDateStr, istRangeBounds, resolvePreset, type RangePreset } from "./ist";

export const MAX_RANGE_DAYS = 366;

const dateStr = z.string().refine(isValidDateStr, "Use YYYY-MM-DD");
const presetIds = RANGE_PRESETS.map((p) => p.id).filter((p) => p !== "custom") as Exclude<RangePreset, "custom">[];

const rangeSchema = z.object({
  from: dateStr.optional(),
  to: dateStr.optional(),
  preset: z.enum(presetIds as [string, ...string[]]).optional(),
});

export class ReportParamError extends Error {}

/** Validate a flat query-string object into base + report-specific params. */
export function parseReportParams<P>(def: ReportDefinition<P>, raw: Record<string, string | undefined>, now = new Date()) {
  const r = rangeSchema.safeParse(raw);
  if (!r.success) throw new ReportParamError(r.error.issues.map((i) => i.message).join("; "));
  let { from, to } = r.data;
  if (!from || !to) {
    const range = resolvePreset((r.data.preset as Exclude<RangePreset, "custom">) ?? "this_month", now);
    from = range.from;
    to = range.to;
  }
  if (from > to) throw new ReportParamError("`from` must be on or before `to`");
  if (daysInRange(from, to) > MAX_RANGE_DAYS) throw new ReportParamError(`Range too long (max ${MAX_RANGE_DAYS} days)`);
  const extra = def.paramsSchema.safeParse(raw);
  if (!extra.success) throw new ReportParamError(extra.error.issues.map((i) => i.message).join("; "));
  const { start, endExclusive } = istRangeBounds(from, to);
  const base: BaseReportParams = { from, to, start, endExclusive };
  return { ...base, ...(extra.data as object) } as BaseReportParams & P;
}

export async function executeReport<P>(
  def: ReportDefinition<P>,
  db: ReportDb,
  params: BaseReportParams & P
): Promise<ReportResult> {
  const rows = await def.run(db, params);
  return {
    id: def.id,
    title: def.title,
    from: params.from,
    to: params.to,
    columns: def.columns.map(({ total: _t, ...c }) => c),
    rows,
    totals: def.noTotals ? null : computeTotals(def.columns, rows),
    generatedAt: new Date().toISOString(),
  };
}
