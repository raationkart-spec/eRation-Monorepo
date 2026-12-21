import * as XLSX from "xlsx";
import type { PartyType } from "@prisma/client";
import { db } from "@/lib/db";
import { createParty, normalizePhone, PartyError } from "./service";

export const MAX_PARTY_IMPORT_ROWS = 5000;

/** Header aliases (lower-cased). Covers our own template and the Vyapar "Party" export/import sheets. */
const ALIASES = {
  name: ["name", "party name", "party", "customer name", "supplier name", "customer", "supplier", "party name*"],
  phone: ["phone", "phone no.", "phone no", "phone number", "contact number", "contact no.", "contact no", "mobile", "mobile no.", "mobile no", "mobile number"],
  type: ["type", "party type", "party category", "customer/supplier"],
  balance: ["opening balance", "opening balance (₹)", "balance", "closing balance", "current balance", "receivable balance"],
  payable: ["payable balance", "opening payable", "to pay"],
  balanceType: ["balance type", "opening balance type", "opening type", "to collect/to pay", "dr/cr"],
  address: ["address", "billing address", "party address", "shipping address"],
  creditLimit: ["credit limit", "credit limit (₹)"],
} as const;
type Field = keyof typeof ALIASES;

export interface PartyImportRow {
  row: number; // 1-based sheet row number
  name: string;
  phone: string | null;
  type: PartyType;
  openingBalance: number; // paise; + = party owes us, − = we owe them
  address: string | null;
  creditLimit: number | null;
  status: "new" | "exists" | "error";
  error?: string;
}

function pickHeaders(headers: string[]): Partial<Record<Field, string>> {
  const out: Partial<Record<Field, string>> = {};
  for (const field of Object.keys(ALIASES) as Field[]) {
    for (const alias of ALIASES[field]) {
      const hit = headers.find((h) => h.trim().toLowerCase() === alias && !Object.values(out).includes(h));
      if (hit !== undefined) { out[field] = hit; break; }
    }
  }
  return out;
}

/** "1,250.50" / "₹ 1250" → paise; returns null when blank, NaN-safe. */
function rupeesToPaise(raw: unknown): number | null {
  if (raw === undefined || raw === null || String(raw).trim() === "") return null;
  const n = Number(String(raw).replace(/[₹,\s]/g, "").replace(/^\((.*)\)$/, "-$1"));
  if (!Number.isFinite(n)) throw new PartyError(`Invalid amount "${raw}"`);
  const paise = Math.round(n * 100);
  if (Math.abs(paise) > 2_147_483_647) throw new PartyError("Amount is too large");
  return paise;
}

function parseType(raw: string, balance: number): PartyType {
  const t = raw.trim().toLowerCase();
  if (/^(both|customer\s*(\/|&|and)\s*supplier)/.test(t)) return "BOTH";
  if (t.startsWith("supp") || t.startsWith("vend")) return "SUPPLIER";
  if (t.startsWith("cust") || t.startsWith("buyer")) return "CUSTOMER";
  return balance < 0 ? "SUPPLIER" : "CUSTOMER";
}

export function parsePartyWorkbook(buffer: Buffer): { rows: PartyImportRow[]; missingColumns: string[] } {
  const wb = XLSX.read(buffer, { type: "buffer" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) throw new PartyError("The workbook has no sheets");
  const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: false });
  if (records.length > MAX_PARTY_IMPORT_ROWS) throw new PartyError(`Too many rows (max ${MAX_PARTY_IMPORT_ROWS})`);
  const headers = records.length ? Object.keys(records[0]) : [];
  const h = pickHeaders(headers);
  if (!h.name) return { rows: [], missingColumns: ["name"] };

  const rows: PartyImportRow[] = records.map((rec, i) => {
    const row = i + 2;
    const cell = (f: Field) => (h[f] ? String(rec[h[f]!] ?? "").trim() : "");
    const base = { row, name: cell("name"), phone: null as string | null, type: "CUSTOMER" as PartyType, openingBalance: 0, address: cell("address") || null, creditLimit: null as number | null };
    try {
      if (!base.name) throw new PartyError("Name is required");
      if (base.name.length > 120) throw new PartyError("Name is longer than 120 characters");
      base.phone = normalizePhone(cell("phone"));
      let balance = rupeesToPaise(cell("balance")) ?? 0;
      const payable = rupeesToPaise(cell("payable"));
      if (payable) balance = -Math.abs(payable);
      const bt = cell("balanceType").toLowerCase();
      if (bt && balance > 0 && /(pay|cr)/.test(bt)) balance = -balance; // "To Pay" / "Cr": we owe them
      if (bt && balance < 0 && /(collect|receiv|dr)/.test(bt)) balance = -balance;
      base.openingBalance = balance;
      base.type = parseType(cell("type"), balance);
      const limit = rupeesToPaise(cell("creditLimit"));
      base.creditLimit = limit !== null && limit >= 0 ? limit : null;
      return { ...base, status: "new" as const };
    } catch (e) {
      return { ...base, status: "error" as const, error: e instanceof PartyError ? e.message : "Invalid row" };
    }
  }).filter((r) => r.name || r.status === "error");

  // Duplicates inside the file (same phone) are errors so a balance is never doubled.
  const seen = new Map<string, number>();
  for (const r of rows) {
    if (r.status === "error" || !r.phone) continue;
    if (seen.has(r.phone)) { r.status = "error"; r.error = `Same phone as row ${seen.get(r.phone)}`; } else seen.set(r.phone, r.row);
  }
  return { rows, missingColumns: [] };
}

/** Marks rows whose phone (or, without phone, exact name) already exists as "exists": they are skipped, never overwritten. */
export async function markExisting(rows: PartyImportRow[]) {
  const phones = rows.filter((r) => r.status === "new" && r.phone).map((r) => r.phone!);
  const names = rows.filter((r) => r.status === "new" && !r.phone).map((r) => r.name);
  const [byPhone, byName] = await Promise.all([
    phones.length ? db.party.findMany({ where: { phone: { in: phones } }, select: { phone: true } }) : [],
    names.length ? db.party.findMany({ where: { name: { in: names }, phone: null }, select: { name: true } }) : [],
  ]);
  const p = new Set(byPhone.map((x) => x.phone));
  const n = new Set(byName.map((x) => x.name));
  for (const r of rows) {
    if (r.status !== "new") continue;
    if (r.phone ? p.has(r.phone) : n.has(r.name)) { r.status = "exists"; r.error = "Party already exists; skipped"; }
  }
  return rows;
}

export function summarize(rows: PartyImportRow[]) {
  const created = rows.filter((r) => r.status === "new");
  return {
    total: rows.length, new: created.length, exists: rows.filter((r) => r.status === "exists").length,
    errors: rows.filter((r) => r.status === "error").length,
    toReceive: created.filter((r) => r.openingBalance > 0).reduce((s, r) => s + r.openingBalance, 0),
    toPay: -created.filter((r) => r.openingBalance < 0).reduce((s, r) => s + r.openingBalance, 0),
  };
}

export async function commitParties(rows: PartyImportRow[], actorId: string) {
  let created = 0;
  const failures: { row: number; error: string }[] = [];
  for (const r of rows.filter((x) => x.status === "new")) {
    try {
      await createParty({ type: r.type, name: r.name, phone: r.phone, address: r.address, creditLimit: r.creditLimit, openingBalance: r.openingBalance }, actorId);
      created += 1;
    } catch (e) {
      const code = (e as { code?: string }).code;
      failures.push({ row: r.row, error: code === "P2002" ? "Phone already exists" : e instanceof PartyError ? e.message : "Could not create party" });
    }
  }
  return { created, failures };
}
