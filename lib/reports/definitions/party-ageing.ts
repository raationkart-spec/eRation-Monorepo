import { Prisma } from "@prisma/client";
import { z } from "zod";
import { istDateStr, istDayStartUtc } from "../ist";
import type { ReportDefinition, ReportRow } from "../types";

const VIEWS = ["receivables", "payables"] as const;

export const partyAgeingSchema = z.object({
  view: z.preprocess((v) => (v === "" ? undefined : v), z.enum(VIEWS).optional()),
});

export type PartyAgeingParams = z.infer<typeof partyAgeingSchema>;

interface PartyRow {
  id: string;
  name: string;
  phone: string | null;
  type: string;
  balance: number;
}

interface LedgerEntryRow {
  partyId: string;
  debit: number;
  credit: number;
  createdAt: Date;
}

/**
 * P4-7: Party outstanding and ageing.
 * Receivables in buckets 0-30 / 31-60 / 61-90 / 90+ days, computed from unpaid sale entries FIFO against payments,
 * plus a payables view.
 */
export const partyAgeing: ReportDefinition<PartyAgeingParams> = {
  id: "party-ageing",
  title: "Party outstanding & ageing",
  description: "Receivables (0–30, 31–60, 61–90, 90+ days) via FIFO matching against payments, plus payables.",
  group: "Parties",
  paramsSchema: partyAgeingSchema,
  filters: [
    {
      key: "view",
      label: "View",
      type: "select",
      options: [
        { value: "receivables", label: "Receivables (they owe us)" },
        { value: "payables", label: "Payables (we owe them)" },
      ],
    },
  ],
  columns: [
    { key: "name", label: "Party", type: "text" },
    { key: "phone", label: "Phone", type: "text" },
    { key: "partyType", label: "Type", type: "text" },
    { key: "b0_30", label: "0–30 days", type: "money", total: "sum" },
    { key: "b31_60", label: "31–60 days", type: "money", total: "sum" },
    { key: "b61_90", label: "61–90 days", type: "money", total: "sum" },
    { key: "b90Plus", label: "90+ days", type: "money", total: "sum" },
    { key: "total", label: "Total outstanding", type: "money", total: "sum" },
  ],
  async run(db, p) {
    const isPayables = p.view === "payables";
    const parties = await db.$queryRaw<PartyRow[]>(Prisma.sql`
      SELECT id, name, phone, type::text AS type, balance
      FROM "Party"
      WHERE ${isPayables ? Prisma.sql`balance < 0` : Prisma.sql`balance > 0`}
      ORDER BY ABS(balance) DESC, name ASC
    `);

    if (parties.length === 0) return [];

    const partyIds = parties.map((pt) => pt.id);
    const entries = await db.$queryRaw<LedgerEntryRow[]>(Prisma.sql`
      SELECT "partyId", debit, credit, "createdAt"
      FROM "PartyLedgerEntry"
      WHERE "partyId" IN (${Prisma.join(partyIds)})
      ORDER BY "createdAt" ASC, id ASC
    `);

    const byParty = new Map<string, LedgerEntryRow[]>();
    for (const e of entries) {
      const list = byParty.get(e.partyId);
      if (list) list.push(e);
      else byParty.set(e.partyId, [e]);
    }

    // Age is measured in IST calendar days relative to `p.to`
    const asOfDayMs = istDayStartUtc(p.to).getTime();
    const DAY_MS = 24 * 60 * 60 * 1000;

    const rows: ReportRow[] = [];
    for (const pt of parties) {
      const outstanding = Math.abs(pt.balance);
      const list = byParty.get(pt.id) ?? [];

      // Positive charges: debits for receivables, credits for payables
      const charges = list
        .map((e) => ({
          amt: isPayables ? e.credit : e.debit,
          createdAt: e.createdAt,
        }))
        .filter((c) => c.amt > 0);

      const totalCharges = charges.reduce((s, c) => s + c.amt, 0);
      let settled = Math.max(0, totalCharges - outstanding);

      let b0_30 = 0;
      let b31_60 = 0;
      let b61_90 = 0;
      let b90Plus = 0;
      let allocated = 0;

      for (const c of charges) {
        const used = Math.min(c.amt, settled);
        settled -= used;
        const unpaid = c.amt - used;
        if (unpaid <= 0) continue;

        allocated += unpaid;
        const entryDayMs = istDayStartUtc(istDateStr(new Date(c.createdAt))).getTime();
        const ageDays = Math.max(0, Math.round((asOfDayMs - entryDayMs) / DAY_MS));

        if (ageDays <= 30) b0_30 += unpaid;
        else if (ageDays <= 60) b31_60 += unpaid;
        else if (ageDays <= 90) b61_90 += unpaid;
        else b90Plus += unpaid;
      }

      // If opening balance exceeded ledger charges, place residual in 90+
      if (outstanding > allocated) {
        b90Plus += outstanding - allocated;
      }

      rows.push({
        name: pt.name,
        phone: pt.phone ?? "",
        partyType: pt.type,
        b0_30,
        b31_60,
        b61_90,
        b90Plus,
        total: outstanding,
      });
    }

    return rows;
  },
};
