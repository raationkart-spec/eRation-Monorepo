import * as XLSX from "xlsx";
import { afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { commitParties, markExisting, parsePartyWorkbook } from "@/lib/parties/import";

vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return { db: new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL }) };
});

const url = process.env.TEST_DATABASE_URL;
const safe = !!url && !/prod/i.test(url) && /localhost|127\.0\.0\.1|test/i.test(url);
const tag = `pimp-${Math.random().toString(36).slice(2, 8)}`;
const phone = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

describe.skipIf(!safe)("party import commit", () => {
  const p1 = phone(), p2 = phone();
  const file = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ["Party Name", "Phone No.", "Opening Balance", "Balance Type"],
      [`${tag} A`, p1, "100.50", "To Collect"],
      [`${tag} B`, p2, "40", "To Pay"],
    ]), "S");
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  };

  afterAll(async () => {
    const ids = (await db.party.findMany({ where: { name: { startsWith: tag } }, select: { id: true } })).map((p) => p.id);
    await db.partyLedgerEntry.deleteMany({ where: { partyId: { in: ids } } });
    await db.party.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { email: `${tag}@example.test` } });
    await db.$disconnect();
  });

  it("creates parties with OPENING ledger entries, and is idempotent on re-run", async () => {
    const rows = await markExisting(parsePartyWorkbook(file()).rows);
    const actor = await db.user.create({ data: { email: `${tag}@example.test`, role: "ADMIN" } });
    const res = await commitParties(rows, actor.id);
    expect(res.failures).toEqual([]);
    expect(res.created).toBe(2);
    const a = await db.party.findUniqueOrThrow({ where: { phone: p1 } });
    const b = await db.party.findUniqueOrThrow({ where: { phone: p2 } });
    expect([a.balance, a.type]).toEqual([10050, "CUSTOMER"]);
    expect([b.balance, b.type]).toEqual([-4000, "SUPPLIER"]);
    const ledger = await db.partyLedgerEntry.findMany({ where: { partyId: a.id } });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ type: "OPENING", debit: 10050 });

    const again = await markExisting(parsePartyWorkbook(file()).rows);
    expect(again.every((r) => r.status === "exists")).toBe(true);
    expect((await commitParties(again, actor.id)).created).toBe(0);
  });
});
