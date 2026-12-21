/**
 * IST (Asia/Kolkata, UTC+05:30, no DST) date helpers for reports.
 * Dates are plain "YYYY-MM-DD" strings in IST; bounds convert them to UTC instants.
 */
export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type RangePreset =
  | "today"
  | "yesterday"
  | "this_week"
  | "this_month"
  | "last_month"
  | "last_7_days"
  | "last_30_days"
  | "custom";

export const RANGE_PRESETS: { id: RangePreset; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "this_week", label: "This week" },
  { id: "this_month", label: "This month" },
  { id: "last_month", label: "Last month" },
  { id: "last_7_days", label: "Last 7 days" },
  { id: "last_30_days", label: "Last 30 days" },
  { id: "custom", label: "Custom" },
];

export function isValidDateStr(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function pad(n: number) {
  return String(n).padStart(2, "0");
}
function fmt(y: number, m: number, d: number) {
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** The IST calendar date ("YYYY-MM-DD") of an instant. */
export function istDateStr(instant: Date): string {
  return new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** UTC instant of 00:00:00 IST on the given IST date. */
export function istDayStartUtc(date: string): Date {
  if (!isValidDateStr(date)) throw new Error(`Invalid date: ${date}`);
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) - IST_OFFSET_MS);
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Inclusive IST date range -> [start, endExclusive) UTC instants. */
export function istRangeBounds(from: string, to: string): { start: Date; endExclusive: Date } {
  if (from > to) throw new Error("`from` must be on or before `to`");
  return { start: istDayStartUtc(from), endExclusive: istDayStartUtc(addDays(to, 1)) };
}

export function daysInRange(from: string, to: string): number {
  return Math.round((istDayStartUtc(to).getTime() - istDayStartUtc(from).getTime()) / DAY_MS) + 1;
}

/** Resolve a preset to an inclusive IST date range. Week starts Monday. */
export function resolvePreset(
  preset: Exclude<RangePreset, "custom">,
  now: Date = new Date()
): { from: string; to: string } {
  const today = istDateStr(now);
  const [y, m, d] = today.split("-").map(Number);
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const y1 = addDays(today, -1);
      return { from: y1, to: y1 };
    }
    case "this_week": {
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
      const back = (dow + 6) % 7;
      return { from: addDays(today, -back), to: today };
    }
    case "this_month":
      return { from: fmt(y, m, 1), to: today };
    case "last_month": {
      const py = m === 1 ? y - 1 : y;
      const pm = m === 1 ? 12 : m - 1;
      const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
      return { from: fmt(py, pm, 1), to: fmt(py, pm, last) };
    }
    case "last_7_days":
      return { from: addDays(today, -6), to: today };
    case "last_30_days":
      return { from: addDays(today, -29), to: today };
  }
}
