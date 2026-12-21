import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { Role } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { buildReceiptModel } from "@/lib/pos/receiptModel";
import { POST as sale } from "@/app/api/admin/pos/sales/route";
import { POST as returned } from "@/app/api/admin/pos/returns/route";
import { POST as voided } from "@/app/api/admin/pos/sales/[id]/void/route";
import { GET as getBatches } from "@/app/api/admin/pos/products/[id]/batches/route";
import { GET as lookup } from "@/app/api/admin/pos/invoices/lookup/route";
import { POST as pair } from "@/app/api/admin/pos/terminals/pair/route";
import { GET as terminals } from "@/app/api/admin/pos/terminals/route";
import { POST as open } from "@/app/api/admin/pos/shifts/open/route";
import { POST as close } from "@/app/api/admin/pos/shifts/close/route";
import { GET as report } from "@/app/api/admin/pos/shifts/[id]/report/route";
import { POST as cash } from "@/app/api/admin/pos/cash-movements/route";
import { POST as reverse } from "@/app/api/admin/pos/cash-movements/[id]/reverse/route";
import { POST as setPin } from "@/app/api/admin/staff/[id]/pin/route";
import { POST as verifyPin } from "@/app/api/admin/pos/pin/verify/route";

const { state } = vi.hoisted(() => ({
  state: { user: null as null | { id: string; name: string; role: Role; permissions?: string[] } },
}));
vi.mock("@/lib/authGuard", async () => {
  const { NextResponse } = await import("next/server");
  return {
    assertAuthorizedRoles: async () => state.user
      ? { authorized: true, user: state.user }
      : { authorized: false, response: NextResponse.json({ error: "Authentication required" }, { status: 401 }) },
  };
});
vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return { db: new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL }) };
});

const url = process.env.TEST_DATABASE_URL;
const localDb = url ? new URL(url) : null;
const safe = localDb && ["localhost", "127.0.0.1", "::1", "[::1]"].includes(localDb.hostname) &&
  !/prod/i.test(localDb.pathname) && localDb.pathname !== "/postgres" && localDb.pathname !== "/";

function post(body: object) {
  return new NextRequest("http://localhost/", { method: "POST", body: JSON.stringify(body) });
}

function get(path: string) {
  return new NextRequest(`http://localhost/${path}`);
}

function routeId(id: string) {
  return { params: Promise.resolve({ id }) };
}

const marker = `pos-${randomUUID()}`;
const who = (role: Role) => ({ id: `${marker}-${role}`, name: role, role });
const cashier = who("CASHIER");
const manager = who("MANAGER");
const admin = who("ADMIN");

describe.skipIf(!safe)("POS server on PostgreSQL", () => {
  let terminalId: string;
  let shiftId: string;
  let regular: string;
  let loose: string;
  let partyId: string;
  const scope = () => ({ terminalId, shiftId });
  const saleBody = (overrides: object = {}) => ({
    ...scope(), idempotencyKey: randomUUID(), lines: [{ productId: regular, qtyMilli: 1000 }],
    payments: [{ method: "CASH", amount: 10000, tenderedAmount: 10000 }], ...overrides,
  });

  beforeAll(async () => {
    await db.user.createMany({ data: [cashier, manager, admin] });
    await db.category.create({ data: { slug: marker, name: marker, emoji: "📦" } });
    await db.storeConfig.create({ data: { id: marker, posInvoicePrefix: "T98", returnInvoicePrefix: "R98" } });
    const terminal = await db.terminal.create({
      data: { name: "Counter 1", storeId: marker, deviceFingerprint: marker },
    });
    terminalId = terminal.id;
    const productData = { categorySlug: marker, storeId: marker, stockMilli: 100000, openingStockMilli: 100000, emoji: "📦" };
    regular = (await db.product.create({ data: {
      ...productData, name: "Pack", price: 10000, mrp: 11000, avgCost: 8000, slug: `${marker}-regular`, unit: "pc",
    } })).id;
    loose = (await db.product.create({ data: {
      ...productData, name: "Grain", price: 20000, mrp: 25000, slug: `${marker}-loose`, unit: "kg", uom: "KG",
      isLoose: true, qtyStepMilli: 125,
    } })).id;
    partyId = (await db.party.create({ data: { type: "CUSTOMER", name: "Siliguri POS Test", phone: marker, creditLimit: 4000 } })).id;
    state.user = cashier;
    const noShift = await sale(post(saleBody({ shiftId: "missing" })));
    expect(noShift.status).toBe(409);
    const opened = await open(post({ terminalId, openingFloat: 100000, denominations: [{ denom: 500, count: 2 }] }));
    expect(opened.status).toBe(201);
    shiftId = (await opened.json()).id;
    expect((await open(post({ terminalId, openingFloat: 0 }))).status).toBe(409);
  });

  afterAll(async () => {
    await db.idempotencyKey.deleteMany({ where: { key: { startsWith: `sale|${marker}` } } });
    await db.cashbookEntry.deleteMany({ where: { storeId: marker } });
    await db.order.deleteMany({ where: { storeId: marker } });
    await db.shift.deleteMany({ where: { storeId: marker } });
    await db.terminal.deleteMany({ where: { storeId: marker } });
    await db.batch.deleteMany({ where: { product: { storeId: marker } } });
    await db.product.deleteMany({ where: { storeId: marker } });
    await db.category.deleteMany({ where: { slug: marker } });
    await db.partyLedgerEntry.deleteMany({ where: { partyId: partyId ?? "unseeded-pos-test-party" } });
    await db.party.deleteMany({ where: { id: partyId ?? "unseeded-pos-test-party" } });
    await db.documentSeries.deleteMany({ where: { storeId: marker } });
    await db.storeConfig.deleteMany({ where: { id: marker } });
    await db.auditLog.deleteMany({ where: { actorId: { startsWith: marker } } });
    await db.user.deleteMany({ where: { id: { startsWith: marker } } });
    await db.$disconnect();
  });

  it("posts split tender, returns a printable invoice, and handles concurrent replay and mismatch", async () => {
    state.user = cashier;
    const payload = saleBody({ payments: [
      { method: "CASH", amount: 6000, tenderedAmount: 10000 },
      { method: "UPI", amount: 4000, reference: "upi-123" },
    ] });
    const [first, second] = await Promise.all([sale(post(payload)), sale(post(payload))]);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect([first, second].filter(r => r.headers.get("X-Idempotent-Replay") === "true")).toHaveLength(1);
    const invoice = await first.json();
    expect(await second.json()).toEqual(invoice);
    expect(invoice).toMatchObject({ total: 10000, amountPaid: 10000, cashTendered: 10000, changeGiven: 4000 });
    expect(buildReceiptModel(invoice)).toMatchObject({ orderNumber: invoice.invoiceNumber, meta: { hasCashPayment: true } });
    const entries = await db.cashbookEntry.findMany({ where: { refId: invoice.id }, orderBy: { account: "asc" } });
    expect(entries).toMatchObject([{ account: "CASH_DRAWER", amount: 6000 }, { account: "UPI", amount: 4000 }]);
    expect(await db.orderItem.findFirst({ where: { orderId: invoice.id } })).toMatchObject({ costAtSale: 8000 });
    expect((await sale(post({ ...payload, notes: "different" }))).status).toBe(409);
    const conflicting = saleBody();
    const simultaneous = await Promise.all([
      sale(post(conflicting)), sale(post({ ...conflicting, notes: "Mismatched concurrent request" })),
    ]);
    expect(simultaneous.map(result => result.status).sort()).toEqual([201, 409]);
  });

  it("enforces the credit limit, audits an override, and credits the party on khata refund", async () => {
    state.user = cashier;
    const input = {
      partyId, payments: [{ method: "UPI", amount: 7000 }, { method: "CREDIT", amount: 3000 }],
    };
    const response = await sale(post(saleBody(input)));
    expect(response.status).toBe(201);
    const invoice = await response.json();
    expect(invoice).toMatchObject({ dueAmount: 3000, amountPaid: 7000, khataBalance: 3000 });
    expect((await sale(post(saleBody(input)))).status).toBe(409);
    state.user = { ...cashier, permissions: ["pos.credit_override"] };
    const override = await sale(post(saleBody(input)));
    expect(override.status).toBe(201);
    expect(await db.auditLog.count({ where: { actorId: cashier.id, action: "pos.credit_override" } })).toBe(1);
    state.user = cashier;
    const refund = await returned(post({ ...scope(), invoiceNumber: invoice.invoiceNumber,
      lines: [{ orderItemId: invoice.items[0].id, qtyMilli: 1000 }], refundMethod: "CREDIT" }));
    expect(refund.status).toBe(201);
    expect(await db.party.findUnique({ where: { id: partyId } })).toMatchObject({ balance: -4000 });
    const found = await lookup(get(`?q=${encodeURIComponent(invoice.invoiceNumber)}`));
    expect(await found.json()).toMatchObject({ invoices: [{ id: invoice.id, items: [{ returnedQtyMilli: 1000 }] }] });
  });

  it("checks roles, MRP, discount cap, 0.375 kg, and short-change settlement", async () => {
    state.user = cashier;
    const denied = saleBody({ lines: [{ productId: regular, qtyMilli: 1000, unitPrice: 10100 }] });
    expect((await sale(post(denied))).status).toBe(403);
    state.user = { ...cashier, permissions: ["!pos.sale"] };
    expect((await sale(post(saleBody()))).status).toBe(403);
    state.user = { ...cashier, permissions: ["pos.price_override", "pos.discount"] };
    const aboveMrp = saleBody({ lines: [{ productId: regular, qtyMilli: 1000, unitPrice: 11001 }] });
    expect((await sale(post(aboveMrp))).status).toBe(400);
    expect((await sale(post(saleBody({ billDiscount: { type: "PCT", bps: 2100 } })))).status).toBe(400);
    const response = await sale(post(saleBody({
      lines: [{ productId: loose, qtyMilli: 375, lineDiscount: { type: "FLAT", amount: 500 } }],
      billDiscount: { type: "PCT", bps: 1000 },
      payments: [{ method: "CASH", amount: 6300, tenderedAmount: 10000 }],
      shortChangeWriteOff: 300,
    })));
    expect(response.status).toBe(201);
    const invoice = await response.json();
    expect(invoice).toMatchObject({
      subtotal: 7500, discount: 1200, billDiscount: 700, roundOff: 300, total: 6600, changeGiven: 3400,
      items: [{ qtyMilli: 375, quantity: 0.375, net: 6600 }], payments: [{ method: "CASH", amount: 6600 }],
    });
    expect(await db.auditLog.findFirst({ where: { entityId: invoice.id, action: "pos.short_change" } })).toBeTruthy();
    expect(await db.product.findUnique({ where: { id: loose } })).toMatchObject({ stockMilli: 99625 });
  });

  it("charges a configured barcode pack price exactly and validates the scanned quantity", async () => {
    state.user = cashier;
    const barcode = await db.productBarcode.create({ data: {
      productId: regular, code: `${marker}-triple`, unitMultiplierMilli: 3000, priceOverride: 29999,
    } });
    const input = saleBody({
      lines: [{ productId: regular, qtyMilli: 3000, barcodeId: barcode.id }],
      payments: [{ method: "UPI", amount: 29999 }],
    });
    const response = await sale(post(input));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      total: 29999, items: [{ barcodeId: barcode.id, qtyMilli: 3000, amount: 29999 }],
    });
    expect((await sale(post(saleBody({ lines: [{ productId: regular, qtyMilli: 1000, barcodeId: barcode.id }] })))).status).toBe(400);
  });

  it("allocates FEFO across lots and rejects selecting an expired batch", async () => {
    state.user = cashier;
    await db.product.update({ where: { id: regular }, data: { trackBatch: true } });
    const batch = (batchNo: string, expiryDate: Date | null) => db.batch.create({
      data: { productId: regular, batchNo, expiryDate, qtyMilli: 1000, mrp: 11000, costPrice: 8000 },
    });
    try {
      const expired = await batch("expired", new Date("2000-01-01"));
      const future = await batch("future", new Date("2099-01-01"));
      const evergreen = await batch("evergreen", null);
      const eligible = await getBatches(get(""), routeId(regular));
      expect(await eligible.json()).toMatchObject({ batches: [{ id: future.id }, { id: evergreen.id }] });
      expect((await sale(post(saleBody({ lines: [{ productId: regular, qtyMilli: 1000, batchId: expired.id }] })))).status).toBe(409);
      const response = await sale(post(saleBody({
        lines: [{ productId: regular, qtyMilli: 2000 }], payments: [{ method: "CARD", amount: 20000 }],
      })));
      expect(response.status).toBe(201);
      const invoice = await response.json();
      expect(invoice.items.map((line: { batchId: string }) => line.batchId).sort()).toEqual([future.id, evergreen.id].sort());
      expect(await db.batch.findUnique({ where: { id: expired.id } })).toMatchObject({ qtyMilli: 1000 });
      expect(await db.batch.findUnique({ where: { id: future.id } })).toMatchObject({ qtyMilli: 0 });
      expect(await db.cashbookEntry.findFirst({ where: { refId: invoice.id } })).toMatchObject({ account: "BANK", amount: 20000 });
    } finally {
      await db.product.update({ where: { id: regular }, data: { trackBatch: false } });
    }
  });

  it("refunds cumulative discounted amounts exactly across 20 concurrent partial returns on two shifts", async () => {
    state.user = { ...cashier, permissions: ["pos.discount"] };
    const response = await sale(post(saleBody({
      lines: [{ productId: loose, qtyMilli: 375, lineDiscount: { type: "FLAT", amount: 1 } }],
      billDiscount: { type: "FLAT", amount: 1 }, payments: [{ method: "UPI", amount: 7498 }],
    })));
    expect(response.status).toBe(201);
    const invoice = await response.json();
    const second = await db.terminal.create({ data: { name: "Counter 2", storeId: marker, deviceFingerprint: `${marker}-second` } });
    const otherOpened = await open(post({ terminalId: second.id, openingFloat: 0 }));
    expect(otherOpened.status).toBe(201);
    const otherShift = (await otherOpened.json()).id;
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => returned(post({
      ...(i % 2 ? scope() : { terminalId: second.id, shiftId: otherShift }),
      orderId: invoice.id, lines: [{ orderItemId: invoice.items[0].id, qtyMilli: 125 }], refundMethod: "UPI",
    }))));
    const accepted = results.filter(r => r.status === 201);
    expect(accepted).toHaveLength(3);
    expect(results.filter(r => r.status === 409)).toHaveLength(17);
    const refunds = await Promise.all(accepted.map(r => r.json()));
    expect(refunds.map(refund => refund.total).sort()).toEqual([2499, 2499, 2500]);
    expect(refunds.every(refund => /^R98\//.test(refund.invoiceNumber))).toBe(true);
    expect(await db.orderItem.findUnique({ where: { id: invoice.items[0].id } })).toMatchObject({ returnedQtyMilli: 375 });
  }, 30000);

  it("voids with reversal rows and reconciles the persisted stock, payment, khata and cashbook totals", async () => {
    state.user = cashier;
    const before = await db.product.findUniqueOrThrow({ where: { id: regular } });
    const balance = (await db.party.findUniqueOrThrow({ where: { id: partyId } })).balance;
    const drawer = (await db.shift.findUniqueOrThrow({ where: { id: shiftId } })).expectedCash;
    const response = await sale(post(saleBody({ partyId, payments: [
      { method: "CASH", amount: 4000, tenderedAmount: 5000 }, { method: "CARD", amount: 1000 }, { method: "CREDIT", amount: 5000 },
    ] })));
    expect(response.status).toBe(201);
    const invoice = await response.json();
    expect((await voided(post({ reason: "Wrong sale" }), routeId(invoice.id))).status).toBe(403);
    state.user = manager;
    expect((await voided(post({ reason: "" }), routeId(invoice.id))).status).toBe(400);
    const result = await voided(post({ reason: "Wrong sale" }), routeId(invoice.id));
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ invoiceNumber: invoice.invoiceNumber, status: "CANCELLED" });
    expect((await voided(post({ reason: "Retry" }), routeId(invoice.id))).status).toBe(409);
    expect(await db.product.findUnique({ where: { id: regular } })).toMatchObject({ stockMilli: before.stockMilli });
    expect(await db.party.findUnique({ where: { id: partyId } })).toMatchObject({ balance });
    expect(await db.shift.findUnique({ where: { id: shiftId } })).toMatchObject({ expectedCash: drawer });
    expect(await db.payment.count({ where: { orderId: invoice.id, reversalOfId: { not: null }, status: "REFUNDED" } })).toBe(3);
    expect(await db.cashbookEntry.count({ where: { refType: "OrderVoid", refId: invoice.id, reversalOfId: { not: null } } })).toBe(2);
    expect(execFileSync("node", ["--import", "tsx", "scripts/reconcile.ts"], {
      env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, encoding: "utf8",
    })).toContain("No ledger drift found");
  });

  it("uses a manager PIN for large petty payouts, reverses once and stores X/Z variance with refunds", async () => {
    state.user = admin;
    expect((await setPin(post({ pin: "654321" }), routeId(manager.id))).status).toBe(200);
    state.user = cashier;
    const initial = (await db.shift.findUniqueOrThrow({ where: { id: shiftId } })).expectedCash;
    const large = { ...scope(), type: "PETTY_PAYOUT", amount: 6000, category: "tea", paidTo: "Vendor" };
    expect((await cash(post(large))).status).toBe(403);
    const approved = await cash(post({ ...large, approverId: manager.id, pin: "654321" }));
    expect(approved.status).toBe(201);
    expect(await approved.json()).toMatchObject({ approvedById: manager.id, amount: 6000 });
    const cashIn = await cash(post({ ...scope(), type: "CASH_IN", amount: 2500 }));
    expect(cashIn.status).toBe(201);
    const petty = await cash(post({ ...scope(), type: "PETTY_PAYOUT", amount: 500, category: "misc" }));
    const entry = await petty.json();
    const reverseInput = { ...scope(), reason: "Received back" };
    expect((await reverse(post(reverseInput), routeId(entry.id))).status).toBe(201);
    expect((await reverse(post(reverseInput), routeId(entry.id))).status).toBe(409);
    const sold = await (await sale(post(saleBody()))).json();
    const refund = await returned(post({ ...scope(), orderId: sold.id, refundMethod: "CASH",
      lines: [{ orderItemId: sold.items[0].id, qtyMilli: 1000, damaged: true }],
    }));
    expect(refund.status).toBe(201);
    const expectedCash = initial - 6000 + 2500 + 10000 - 10000;
    const x = await report(get("?type=X"), routeId(shiftId));
    expect(await x.json()).toMatchObject({ expectedCash, pettyByCategory: { tea: 6000 }, refundsByTender: { CASH: 10000 } });
    const countedCash = 100000;
    const closed = await close(post({ ...scope(), countedCash: [{ denom: 500, count: 2 }] }));
    expect(closed.status).toBe(200);
    const shift = await closed.json();
    expect(shift).toMatchObject({ countedCash, variance: countedCash - expectedCash, status: "CLOSED" });
    const z = await report(get("?type=Z"), routeId(shiftId));
    expect(await z.json()).toEqual(shift.zReport);
    expect((await sale(post(saleBody()))).status).toBe(409);
    state.user = manager;
    expect((await voided(post({ reason: "Closed shift" }), routeId(sold.id))).status).toBe(409);
  });

  it("locks the PIN after 5 failures and resets it when an admin changes the PIN", async () => {
    state.user = admin;
    const set = () => setPin(post({ pin: "1234" }), routeId(cashier.id));
    const verify = async (pin: string) => {
      state.user = cashier;
      return verifyPin(post({ userId: cashier.id, pin }));
    };
    expect((await set()).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await verify("9999")).status).toBe(403);
    expect((await verify("9999")).status).toBe(423);
    expect((await verify("1234")).status).toBe(423);
    const locked = await db.user.findUniqueOrThrow({ where: { id: cashier.id } });
    expect(locked.posPinFailures).toBe(5);
    expect(locked.posPinLockedUntil?.getTime()).toBeGreaterThan(Date.now() + 14 * 60 * 1000);
    state.user = admin;
    expect((await set()).status).toBe(200);
    expect(await (await verify("1234")).json()).toMatchObject({ verified: true, user: { id: cashier.id } });
  });

  it("pairs a terminal once, stores a hash, and keeps pairing secrets out of the list", async () => {
    state.user = cashier;
    const payload = { action: "create", name: "Desktop", storeId: marker };
    expect((await pair(post(payload))).status).toBe(403);
    state.user = admin;
    const created = await pair(post(payload));
    expect(created.status).toBe(201);
    const { code, terminal } = await created.json();
    state.user = null;
    const exchange = { action: "exchange", code, deviceFingerprint: `${marker}-desktop` };
    const attempts = await Promise.all([pair(post(exchange)), pair(post(exchange))]);
    expect(attempts.map(r => r.status).sort()).toEqual([200, 409]);
    const paired = await attempts.find(r => r.status === 200)!.json();
    const persisted = await db.terminal.findUniqueOrThrow({ where: { id: terminal.id } });
    expect(persisted.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(persisted.tokenHash).not.toBe(paired.token);
    expect(persisted.pairingCodeHash).toBeNull();
    state.user = admin;
    const list = (await (await terminals()).json()).terminals;
    const listed = list.find((t: { id: string }) => t.id === terminal.id);
    expect(listed).toMatchObject({ name: "Desktop" });
    expect(listed).not.toHaveProperty("tokenHash");
  });
});
