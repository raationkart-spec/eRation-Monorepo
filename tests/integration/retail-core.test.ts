import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { nextNumber, reserveBlock } from "@/lib/docs/series";
import { postEntry } from "@/lib/accounts/partyLedger";
import { getBalance, getCashflow, postCash } from "@/lib/accounts/cashbook";
import { GET as getPosProducts } from "@/app/api/admin/pos/products/route";
import { POST as checkout } from "@/app/api/admin/pos/orders/route";

const testId = vi.hoisted(() => `retail-${crypto.randomUUID()}`);

vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return { db: new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL }) };
});
vi.mock("@/lib/authGuard", () => ({
  assertAuthorizedRoles: async () => ({ authorized: true, user: { id: testId, role: "CASHIER", name: "Test cashier" } }),
}));

const testUrl = process.env.TEST_DATABASE_URL;
const safeTestDb = !!testUrl && !/prod/i.test(testUrl) &&
  /localhost|127\.0\.0\.1|test/i.test(testUrl);
const transactionOptions = { maxWait: 30_000, timeout: 30_000 };

describe.skipIf(!safeTestDb)("Retail core on PostgreSQL", () => {
  beforeAll(async () => {
    await db.user.create({ data: { id: testId, role: "CASHIER" } });
    await db.category.create({ data: { slug: testId, name: "Retail tests", emoji: "📦" } });
    await db.storeConfig.create({ data: { id: testId, posInvoicePrefix: "T99" } });
  });

  afterAll(async () => {
    await db.cashbookEntry.deleteMany({ where: { OR: [{ storeId: testId }, { actorId: testId }] } });
    await db.shift.deleteMany({ where: { storeId: testId } });
    await db.terminal.deleteMany({ where: { storeId: testId } });
    await db.idempotencyKey.deleteMany({ where: { key: { startsWith: testId } } });
    await db.order.deleteMany({ where: { cashierId: testId } });
    await db.batch.deleteMany({ where: { product: { categorySlug: testId } } });
    await db.product.deleteMany({ where: { categorySlug: testId } });
    await db.category.deleteMany({ where: { slug: testId } });
    await db.partyLedgerEntry.deleteMany({ where: { partyId: testId } });
    await db.party.deleteMany({ where: { id: testId } });
    await db.documentSeries.deleteMany({ where: { storeId: testId } });
    await db.storeConfig.deleteMany({ where: { id: testId } });
    await db.user.deleteMany({ where: { id: testId } });
    await db.$disconnect();
  });

  it("serializes 500 simultaneous invoices, rolls back a number, and switches FY at midnight IST", async () => {
    const before = { storeId: testId, at: new Date("2027-03-31T18:29:59.999Z") };
    const after = { storeId: testId, at: new Date("2027-03-31T18:30:00.000Z") };
    const invoices = await Promise.all(
      Array.from({ length: 500 }, () => db.$transaction((tx) => nextNumber(tx, "POS", before), transactionOptions))
    );
    expect(invoices.sort()).toEqual(
      Array.from({ length: 500 }, (_, i) => `T99/26-27/${String(i + 1).padStart(6, "0")}`)
    );

    await expect(db.$transaction(async (tx) => {
      expect(await nextNumber(tx, "POS", before)).toBe("T99/26-27/000501");
      throw new Error("rollback invoice");
    })).rejects.toThrow("rollback invoice");
    expect(await db.$transaction((tx) => nextNumber(tx, "POS", before))).toBe("T99/26-27/000501");

    const block = await db.$transaction((tx) => reserveBlock(tx, "POS", 3, after));
    expect(block).toEqual({ prefix: "T99", fy: "27-28", start: 1, end: 3 });
    expect(await db.$transaction((tx) => nextNumber(tx, "POS", after))).toBe("T99/27-28/000004");
    expect(await db.$transaction((tx) => nextNumber(tx, "ONLINE", after))).toBe("SO/27-28/000001");
  }, 40_000);

  it("posts 50 parallel party entries and atomically enforces the credit limit", async () => {
    await db.party.create({ data: { id: testId, name: "Test customer", type: "CUSTOMER", creditLimit: 5000 } });
    const debit = (tx: Parameters<typeof postEntry>[0], amount: number, allowOverLimit = false) =>
      postEntry(tx, { partyId: testId, type: "SALE", debit: amount, allowOverLimit });
    const entries = await Promise.all(
      Array.from({ length: 50 }, () => db.$transaction((tx) => debit(tx, 100), transactionOptions))
    );
    expect(entries.map((row) => row.balanceAfter).sort((a, b) => a - b))
      .toEqual(Array.from({ length: 50 }, (_, i) => (i + 1) * 100));
    await expect(db.$transaction((tx) => debit(tx, 1))).rejects.toThrow("credit limit");
    expect(await db.party.findUnique({ where: { id: testId } })).toMatchObject({ balance: 5000 });
    expect(await db.partyLedgerEntry.count({ where: { partyId: testId } })).toBe(50);
    expect(await db.$transaction((tx) => debit(tx, 25, true))).toMatchObject({ balanceAfter: 5025 });
    const totals = await db.partyLedgerEntry.aggregate({
      where: { partyId: testId }, _sum: { debit: true, credit: true },
    });
    const party = await db.party.findUniqueOrThrow({ where: { id: testId } });
    expect(party.balance).toBe(totals._sum.debit! - totals._sum.credit!);
  });

  it("reports cashflow across accounts and reconciles the cash drawer to the shift", async () => {
    const terminal = await db.terminal.create({
      data: { name: "Test terminal", storeId: testId, deviceFingerprint: testId },
    });
    const shift = await db.shift.create({
      data: { storeId: testId, terminalId: terminal.id, cashierId: testId, openingFloat: 1000 },
    });
    const from = new Date("2027-01-02T00:00:00Z");
    const to = new Date("2027-01-03T00:00:00Z");
    const prior = new Date("2027-01-01T23:59:59Z");
    const meta = { shiftId: shift.id, storeId: testId, actorId: testId };
    await db.$transaction(async (tx) => {
      await postCash(tx, { ...meta, account: "CASH_DRAWER", direction: "IN", type: "OPENING", amount: 1000, createdAt: prior });
      await postCash(tx, { ...meta, account: "CASH_DRAWER", direction: "IN", type: "SALE", amount: 600, createdAt: from });
      await postCash(tx, { ...meta, account: "CASH_DRAWER", direction: "OUT", type: "PETTY_PAYOUT", category: "tea", amount: 200, createdAt: from });
      await postCash(tx, { ...meta, account: "CASH_DRAWER", direction: "OUT", type: "BANK_DEPOSIT", amount: 300, createdAt: from });
      await postCash(tx, { ...meta, account: "BANK", direction: "IN", type: "BANK_DEPOSIT", amount: 300, createdAt: from });
      await postCash(tx, { ...meta, account: "UPI", direction: "IN", type: "SALE", amount: 450, createdAt: to });
    });
    const cashflow = await getCashflow({ from, to, storeId: testId });
    expect(cashflow.accounts.CASH_DRAWER).toEqual({
      opening: 1000, inflowsByType: { SALE: 600 }, outflowsByType: { PETTY_PAYOUT: 200, BANK_DEPOSIT: 300 },
      outflowsByCategory: { tea: 200 }, closing: 1100,
    });
    expect(cashflow.accounts.BANK.closing).toBe(300);
    expect(cashflow.accounts.UPI.closing).toBe(0);
    expect(cashflow.combined.closing).toBe(1400);
    expect(await getBalance("CASH_DRAWER", to, testId)).toBe(1100);
    expect(await db.shift.findUnique({ where: { id: shift.id } })).toMatchObject({ expectedCash: 1100 });
  });

  it("records a 375 milli-unit POS cash sale at net amount and replays it without another cashbook entry", async () => {
    const product = await db.product.create({
      data: { name: "Loose grain", slug: testId, categorySlug: testId, storeId: testId, unit: "kg", uom: "KG",
        qtyStepMilli: 125, isLoose: true, price: 20000, mrp: 24000, stockMilli: 1000, openingStockMilli: 1000, emoji: "🌾" },
    });
    const code = `${testId}-barcode`;
    await db.productBarcode.create({ data: { productId: product.id, code, unitMultiplierMilli: 500 } });
    const lookup = await getPosProducts(new NextRequest(`http://localhost/api/admin/pos/products?q=${code}`));
    expect(await lookup.json()).toMatchObject({
      exact: true, products: [{ id: product.id, stockQty: 1, stockMilli: 1000,
        barcodes: [{ code, unitMultiplierMilli: 500 }] }],
    });
    const send = (qtyMilli: number, key: string, method = "CASH") => checkout(new NextRequest("http://localhost/api/admin/pos/orders", {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ items: [{ productId: product.id, qtyMilli }], payment: { method, tendered: 10000 } }),
    }));
    await db.product.update({ where: { id: product.id }, data: { trackBatch: true } });
    await db.batch.create({ data: { productId: product.id, batchNo: "expired",
      expiryDate: new Date("2020-01-01T00:00:00Z"), mrp: 24000, costPrice: 10000, qtyMilli: 1000 } });
    expect((await send(375, `${testId}-expired`)).status).toBe(409);
    await db.batch.deleteMany({ where: { productId: product.id } });
    await db.product.update({ where: { id: product.id }, data: { trackBatch: false } });
    expect((await send(374, `${testId}-invalid`)).status).toBe(400);
    const saleKey = `${testId}-${randomUUID()}`;
    const response = await send(375, saleKey);
    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(payload.receipt.items).toMatchObject([{ quantity: 0.375, total: 7500 }]);
    expect(payload.order.invoiceNumber).toMatch(/^T99\/\d{2}-\d{2}\/\d{6}$/);
    expect(await db.order.findUnique({ where: { id: payload.order.id }, include: { items: true } })).toMatchObject({
      cashTendered: 10000, changeGiven: 2500, total: 7500,
      items: [{ qtyMilli: 375, quantity: 1, subtotal: 7500 }],
    });
    expect((await send(375, saleKey)).headers.get("X-Idempotent-Replay")).toBe("true");
    expect(await db.product.findUnique({ where: { id: product.id } })).toMatchObject({ stockMilli: 625 });
    expect(await db.stockMovement.findMany({ where: { productId: product.id } })).toMatchObject([
      { deltaMilli: -375, beforeMilli: 1000, afterMilli: 625 },
    ]);
    expect(await db.cashbookEntry.findMany({ where: { refId: payload.order.id } })).toMatchObject([
      { account: "CASH_DRAWER", direction: "IN", type: "SALE", amount: 7500, actorId: testId },
    ]);
    const card = await send(125, `${testId}-card`, "CARD");
    expect(card.status).toBe(201);
    const cardSale = await card.json();
    expect(await db.cashbookEntry.findMany({ where: { refId: cardSale.order.id } })).toMatchObject([
      { account: "BANK", direction: "IN", type: "SALE", amount: 2500 },
    ]);
  });
});
