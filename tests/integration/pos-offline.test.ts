import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { Role } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { getReport } from "@/lib/reports/registry";
import { GET as getCatalog } from "@/app/api/admin/pos/catalog/route";
import { GET as getStock } from "@/app/api/admin/pos/stock/route";
import { POST as pair } from "@/app/api/admin/pos/terminals/pair/route";
import { POST as reserveInvoiceBlock } from "@/app/api/admin/pos/terminals/[id]/invoice-block/route";
import { POST as openShift } from "@/app/api/admin/pos/shifts/open/route";
import { GET as getCurrentShift } from "@/app/api/admin/pos/shifts/current/route";
import { POST as createSale } from "@/app/api/admin/pos/sales/route";

const { state } = vi.hoisted(() => ({
  state: { user: null as null | { id: string; name: string; role: Role; permissions?: string[] } },
}));

vi.mock("@/lib/authGuard", async () => {
  const { NextResponse } = await import("next/server");
  return {
    assertAuthorizedRoles: async () =>
      state.user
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
const safe =
  localDb &&
  ["localhost", "127.0.0.1", "::1", "[::1]"].includes(localDb.hostname) &&
  !/prod/i.test(localDb.pathname) &&
  localDb.pathname !== "/postgres" &&
  localDb.pathname !== "/";

const marker = `offline-${randomUUID()}`;
const admin = { id: `${marker}-ADMIN`, name: "Admin", role: "ADMIN" as Role };
const cashier = { id: `${marker}-CASHIER`, name: "Cashier", role: "CASHIER" as Role };

function post(body: object, headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost/", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function get(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost/${path}`, { headers });
}

describe.skipIf(!safe)("POS offline server integration on PostgreSQL", () => {
  let terminalId: string;
  let terminalToken: string;
  let shiftId: string;
  let grant: string;
  let prodA: string;
  let prodB: string;
  let partyId: string;

  beforeAll(async () => {
    await db.user.createMany({ data: [admin, cashier] });
    await db.category.create({ data: { slug: marker, name: marker, emoji: "📦" } });
    await db.storeConfig.create({ data: { id: marker, posInvoicePrefix: "OF", allowNegativeStock: false } });

    state.user = admin;
    const pairing = await pair(post({ action: "create", name: "Offline Counter", storeId: marker }));
    expect(pairing.status).toBe(201);
    const pairData = await pairing.json();
    terminalId = pairData.terminal.id;

    state.user = null;
    const exchanged = await pair(
      post({ action: "exchange", code: pairData.code, deviceFingerprint: `${marker}-fp` }),
    );
    expect(exchanged.status).toBe(200);
    terminalToken = (await exchanged.json()).token;

    const p1 = await db.product.create({
      data: {
        categorySlug: marker,
        storeId: marker,
        name: "Offline Rice",
        slug: `${marker}-rice`,
        unit: "kg",
        price: 6000,
        mrp: 6500,
        stockMilli: 2000,
        openingStockMilli: 2000,
        emoji: "🍚",
      },
    });
    const p2 = await db.product.create({
      data: {
        categorySlug: marker,
        storeId: marker,
        name: "Offline Sugar",
        slug: `${marker}-sugar`,
        unit: "kg",
        price: 4500,
        mrp: 5000,
        stockMilli: 5000,
        openingStockMilli: 5000,
        emoji: "🧂",
      },
    });
    prodA = p1.id;
    prodB = p2.id;

    partyId = (
      await db.party.create({
        data: { type: "CUSTOMER", name: "Offline Khata", phone: marker.slice(0, 20), creditLimit: 2000 },
      })
    ).id;

    state.user = cashier;
    const opened = await openShift(post({ terminalId, openingFloat: 10000 }));
    expect(opened.status).toBe(201);
    shiftId = (await opened.json()).id;

    process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "test-offline-secret-key-for-vitest";
    const currentRes = await getCurrentShift(
      get(`/api/admin/pos/shifts/current?terminalId=${terminalId}`, { "X-Terminal-Token": terminalToken }),
    );
    expect(currentRes.status).toBe(200);
    grant = (await currentRes.json()).offlineGrant;
    expect(grant).toBeTruthy();
  });

  afterAll(async () => {
    await db.idempotencyKey.deleteMany({ where: { key: { startsWith: `sale|${marker}` } } });
    await db.cashbookEntry.deleteMany({ where: { storeId: marker } });
    await db.order.deleteMany({ where: { storeId: marker } });
    await db.shift.deleteMany({ where: { storeId: marker } });
    await db.terminal.deleteMany({ where: { storeId: marker } });
    await db.product.deleteMany({ where: { storeId: marker } });
    await db.category.deleteMany({ where: { slug: marker } });
    await db.partyLedgerEntry.deleteMany({ where: { partyId } });
    await db.party.deleteMany({ where: { id: partyId } });
    await db.documentSeries.deleteMany({ where: { storeId: marker } });
    await db.storeConfig.deleteMany({ where: { id: marker } });
    await db.auditLog.deleteMany({ where: { actorId: { startsWith: marker } } });
    await db.user.deleteMany({ where: { id: { startsWith: marker } } });
    await db.$disconnect();
  });

  it("syncs catalog with cursor pagination, deltas, and tombstones using terminal token", async () => {
    state.user = null;
    const unauth = await getCatalog(get("/api/admin/pos/catalog"));
    expect(unauth.status).toBe(401);

    const page1 = await getCatalog(
      get("/api/admin/pos/catalog?limit=1", { "X-Terminal-Token": terminalToken }),
    );
    expect(page1.status).toBe(200);
    const body1 = await page1.json();
    expect(body1.products).toHaveLength(1);
    expect(body1.nextCursor).toBeTruthy();
    expect(body1.serverTime).toBeTruthy();

    const page2 = await getCatalog(
      get(`/api/admin/pos/catalog?limit=1&cursor=${encodeURIComponent(body1.nextCursor)}`, {
        "X-Terminal-Token": terminalToken,
      }),
    );
    expect(page2.status).toBe(200);
    const body2 = await page2.json();
    expect(body2.products).toHaveLength(1);
    expect(body2.nextCursor).toBeNull();

    const watermark = body2.serverTime;
    await new Promise((r) => setTimeout(r, 20));
    await db.product.update({ where: { id: prodB }, data: { isActive: false, price: 4600 } });

    const delta = await getCatalog(
      get(`/api/admin/pos/catalog?since=${encodeURIComponent(watermark)}`, {
        "X-Terminal-Token": terminalToken,
      }),
    );
    expect(delta.status).toBe(200);
    const deltaBody = await delta.json();
    expect(deltaBody.tombstones).toContain(prodB);
    expect(deltaBody.products).toHaveLength(0);
  });

  it("reserves invoice blocks, validates offline invoice bounds/reuse, allows negative stock & warns on credit, and replays idempotently", async () => {
    state.user = null;
    const unauthBlock = await reserveInvoiceBlock(post({ size: 200 }), {
      params: Promise.resolve({ id: terminalId }),
    });
    expect(unauthBlock.status).toBe(401);

    const blockRes = await reserveInvoiceBlock(
      post({ size: 200 }, { "X-Terminal-Token": terminalToken }),
      { params: Promise.resolve({ id: terminalId }) },
    );
    expect(blockRes.status).toBe(201);
    const block = await blockRes.json();
    expect(block).toMatchObject({ terminalId, prefix: "OF", start: 1, end: 200, next: 1, size: 200 });

    const inv1 = `${block.prefix}/${block.fy}/000001`;
    const invOutOfBlock = `${block.prefix}/${block.fy}/000201`;

    state.user = null;
    // Out of block -> 409
    const outRes = await createSale(
      post({
        terminalId,
        shiftId,
        cashierId: cashier.id,
        offlineGrant: grant,
        idempotencyKey: randomUUID(),
        isOffline: true,
        offlineInvoiceNumber: invOutOfBlock,
        createdAtClient: new Date().toISOString(),
        lines: [{ productId: prodA, qtyMilli: 1000 }],
        payments: [{ method: "CASH", amount: 6000, tenderedAmount: 6000 }],
      }, { "X-Terminal-Token": terminalToken }),
    );
    expect(outRes.status).toBe(409);

    // Offline sale driving stock negative (stockMilli was 2000, selling 5000 -> -3000) + over credit limit (limit 2000, credit 30000)
    const saleKey = randomUUID();
    const offlinePayload = {
      terminalId,
      shiftId,
      cashierId: cashier.id,
      offlineGrant: grant,
      idempotencyKey: saleKey,
      partyId,
      isOffline: true,
      offlineInvoiceNumber: inv1,
      createdAtClient: new Date().toISOString(),
      lines: [{ productId: prodA, qtyMilli: 5000 }],
      payments: [{ method: "CREDIT", amount: 30000 }],
    };

    const okRes = await createSale(post(offlinePayload, { "X-Terminal-Token": terminalToken }));
    expect(okRes.status).toBe(201);
    const invoice = await okRes.json();
    expect(invoice.invoiceNumber).toBe(inv1);

    const dbOrder = await db.order.findUnique({ where: { id: invoice.id } });
    expect(dbOrder).toMatchObject({ isOffline: true, hasNegativeStock: true });

    const dbProduct = await db.product.findUnique({ where: { id: prodA } });
    expect(dbProduct?.stockMilli).toBe(-3000);

    // Audit logs for negative stock & offline credit warning
    expect(
      await db.auditLog.count({ where: { entityId: invoice.id, action: "pos.negative_stock" } }),
    ).toBe(1);
    expect(
      await db.auditLog.count({ where: { entityId: invoice.id, action: "pos.offline_credit_warning" } }),
    ).toBe(1);

    // Replay of the same offline sale is idempotent
    const replayRes = await createSale(post(offlinePayload, { "X-Terminal-Token": terminalToken }));
    expect(replayRes.status).toBe(201);
    expect(replayRes.headers.get("X-Idempotent-Replay")).toBe("true");
    expect(await replayRes.json()).toEqual(invoice);

    // Reuse of the same offlineInvoiceNumber with a different idempotencyKey -> 409
    const reuseRes = await createSale(
      post({
        terminalId,
        shiftId,
        cashierId: cashier.id,
        offlineGrant: grant,
        idempotencyKey: randomUUID(),
        isOffline: true,
        offlineInvoiceNumber: inv1,
        createdAtClient: new Date().toISOString(),
        lines: [{ productId: prodA, qtyMilli: 1000 }],
        payments: [{ method: "CASH", amount: 6000, tenderedAmount: 6000 }],
      }, { "X-Terminal-Token": terminalToken }),
    );
    expect(reuseRes.status).toBe(409);

    // Stock delta endpoint reflects negative stock
    const stockRes = await getStock(
      get(`/api/admin/pos/stock?since=${encodeURIComponent(new Date(Date.now() - 60_000).toISOString())}`, {
        "X-Terminal-Token": terminalToken,
      }),
    );
    expect(stockRes.status).toBe(200);
    const stockBody = await stockRes.json();
    expect(stockBody.items.some((i: { productId: string; stockMilli: number }) => i.productId === prodA && i.stockMilli === -3000)).toBe(true);

    // Negative stock report definition exists and runs cleanly
    const negReport = getReport("negative-stock");
    expect(negReport).toBeTruthy();
    const rows = await negReport!.run(db as any, {});
    expect(Array.isArray(rows)).toBe(true);
  });
});
