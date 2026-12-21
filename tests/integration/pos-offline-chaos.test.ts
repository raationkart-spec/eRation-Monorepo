import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { NextRequest } from "next/server";
import type { Role } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { runReconcile } from "@/lib/integrity/reconcile";
import { offlineGrant } from "@/lib/pos/offlineAuth";
import { GET as getCatalog } from "@/app/api/admin/pos/catalog/route";
import { POST as pair } from "@/app/api/admin/pos/terminals/pair/route";
import { POST as reserveInvoiceBlock } from "@/app/api/admin/pos/terminals/[id]/invoice-block/route";
import { POST as openShift } from "@/app/api/admin/pos/shifts/open/route";
import { POST as closeShift } from "@/app/api/admin/pos/shifts/close/route";
import { GET as getCurrentShift } from "@/app/api/admin/pos/shifts/current/route";
import { POST as createSale } from "@/app/api/admin/pos/sales/route";
import { POST as createCashMovement } from "@/app/api/admin/pos/cash-movements/route";

const require = createRequire(import.meta.url);
const { createOfflineService } = require("../../desktop/src/offline");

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

const marker = `chaos-${randomUUID()}`;
const admin = { id: `${marker}-ADMIN`, name: "Chaos Admin", role: "ADMIN" as Role };
const cashierA = { id: `${marker}-CASHIER-A`, name: "Cashier A", role: "CASHIER" as Role };
const cashierB = { id: `${marker}-CASHIER-B`, name: "Cashier B", role: "CASHIER" as Role };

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

describe.skipIf(!safe)("POS offline chaos & reconciliation on PostgreSQL", () => {
  let terminalId: string;
  let terminalToken: string;
  let shiftId: string;
  let grantA: string;
  let prodLoose: string;
  let prodUnit: string;

  beforeAll(async () => {
    process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "test-offline-chaos-secret";
    await db.user.createMany({ data: [admin, cashierA, cashierB] });
    await db.category.create({ data: { slug: marker, name: marker, emoji: "📦" } });
    await db.storeConfig.create({ data: { id: marker, posInvoicePrefix: "CH", allowNegativeStock: false } });

    state.user = admin;
    const pairing = await pair(post({ action: "create", name: "Chaos Counter", storeId: marker }));
    expect(pairing.status).toBe(201);
    const pairData = await pairing.json();
    terminalId = pairData.terminal.id;

    state.user = null;
    const exchanged = await pair(
      post({ action: "exchange", code: pairData.code, deviceFingerprint: `${marker}-fp` }),
    );
    expect(exchanged.status).toBe(200);
    terminalToken = (await exchanged.json()).token;

    const pLoose = await db.product.create({
      data: {
        categorySlug: marker,
        storeId: marker,
        name: "Chaos Loose Dal",
        slug: `${marker}-dal`,
        unit: "kg",
        uom: "KG",
        isLoose: true,
        qtyStepMilli: 250,
        price: 10000,
        mrp: 12000,
        stockMilli: 100_000,
        openingStockMilli: 100_000,
        emoji: "🫘",
      },
    });
    const pUnit = await db.product.create({
      data: {
        categorySlug: marker,
        storeId: marker,
        name: "Chaos Tea Pack",
        slug: `${marker}-tea`,
        unit: "pc",
        uom: "PCS",
        isLoose: false,
        qtyStepMilli: 1000,
        price: 5000,
        mrp: 5500,
        stockMilli: 100_000,
        openingStockMilli: 100_000,
        emoji: "🍵",
      },
    });
    prodLoose = pLoose.id;
    prodUnit = pUnit.id;

    state.user = cashierA;
    const opened = await openShift(post({ terminalId, openingFloat: 10000 }));
    expect(opened.status).toBe(201);
    shiftId = (await opened.json()).id;

    const cur = await getCurrentShift(
      get(`/api/admin/pos/shifts/current?terminalId=${terminalId}`, { "X-Terminal-Token": terminalToken }),
    );
    expect(cur.status).toBe(200);
    grantA = (await cur.json()).offlineGrant;
    expect(grantA).toBeTruthy();
  }, 30_000);

  afterAll(async () => {
    await db.idempotencyKey.deleteMany({
      where: {
        OR: [
          { key: { startsWith: `sale|${marker}` } },
          { key: { startsWith: `cash|${marker}` } },
        ],
      },
    });
    await db.cashbookEntry.deleteMany({ where: { storeId: marker } });
    await db.order.deleteMany({ where: { storeId: marker } });
    await db.shift.deleteMany({ where: { storeId: marker } });
    await db.terminal.deleteMany({ where: { storeId: marker } });
    await db.product.deleteMany({ where: { storeId: marker } });
    await db.category.deleteMany({ where: { slug: marker } });
    await db.documentSeries.deleteMany({ where: { storeId: marker } });
    await db.storeConfig.deleteMany({ where: { id: marker } });
    await db.auditLog.deleteMany({ where: { actorId: { startsWith: marker } } });
    await db.user.deleteMany({ where: { id: { startsWith: marker } } });
    await db.$disconnect();
  });

  it("syncs 50 offline sales + cash movement across mid-sync kill with zero duplicates and zero reconcile drift", async () => {
    let killAtCall = 25;
    let saleCalls = 0;
    let networkOnline = true;
    let fakeNow = Date.now();

    const fetchToHandlers = async (urlStr: string, init: RequestInit) => {
      if (!networkOnline) throw new Error("ECONNREFUSED");
      const u = new URL(urlStr);
      const headers = (init.headers || {}) as Record<string, string>;
      if (u.pathname.endsWith("/invoice-block")) {
        const res = await reserveInvoiceBlock(
          post(JSON.parse(String(init.body || "{}")), headers),
          { params: Promise.resolve({ id: terminalId }) },
        );
        return { ok: res.ok, status: res.status, json: () => res.json() };
      }
      if (u.pathname.endsWith("/catalog")) {
        const res = await getCatalog(get(`${u.pathname}${u.search}`, headers));
        return { ok: res.ok, status: res.status, json: () => res.json() };
      }
      if (u.pathname.endsWith("/sales")) {
        saleCalls += 1;
        const res = await createSale(post(JSON.parse(String(init.body || "{}")), headers));
        if (saleCalls === killAtCall) {
          killAtCall = -1;
          throw new Error("Simulated mid-sync crash after server commit");
        }
        return { ok: res.ok, status: res.status, json: () => res.json() };
      }
      if (u.pathname.endsWith("/cash-movements")) {
        const res = await createCashMovement(post(JSON.parse(String(init.body || "{}")), headers));
        return { ok: res.ok, status: res.status, json: () => res.json() };
      }
      throw new Error(`Unhandled URL in test: ${urlStr}`);
    };

    const service = createOfflineService({
      dbPath: ":memory:",
      forceMemory: true,
      getConfig: () => ({
        baseUrl: "http://localhost",
        terminalId,
        terminalToken,
      }),
      fetchImpl: fetchToHandlers,
      nowFn: () => fakeNow,
    });

    state.user = null;
    await service.syncNow();
    service.saveOfflineSession({
      terminal: { id: terminalId, name: "Chaos Counter", storeId: marker },
      shift: { id: shiftId, cashierId: cashierA.id, terminalId },
      cashier: cashierA,
      offlineGrant: grantA,
    });

    networkOnline = false;
    // Queue 50 offline sales (25 split-tender loose qty + 25 unit cash) + 1 petty payout
    for (let i = 0; i < 50; i += 1) {
      if (i % 2 === 0) {
        // 750g @ 10000 paise/kg = 7500 paise (split: 5000 CASH + 2500 UPI)
        service.queueSale({
          terminalId,
          shiftId,
          lines: [{ productId: prodLoose, qtyMilli: 750 }],
          payments: [
            { method: "CASH", amount: 5000, tenderedAmount: 5000 },
            { method: "UPI", amount: 2500, reference: `CHAOS-${i}` },
          ],
        });
      } else {
        // 1 unit @ 5000 paise CASH
        service.queueSale({
          terminalId,
          shiftId,
          lines: [{ productId: prodUnit, qtyMilli: 1000 }],
          payments: [{ method: "CASH", amount: 5000, tenderedAmount: 5000 }],
        });
      }
    }

    service.queueCashMovement({
      terminalId,
      shiftId,
      type: "PETTY_PAYOUT",
      amount: 1500,
      category: "tea",
      note: "Offline chaos tea",
    });

    expect(service.getSyncStatus().pending).toBe(51);

    // First push: crashes after #25 commits on server
    networkOnline = true;
    fakeNow += 120_000;
    await service.syncEngine.pushOutboxOnce();
    expect(await db.order.count({ where: { shiftId } })).toBe(25);
    expect(service.getSyncStatus().pending).toBe(27);

    // Replay: #25 replays idempotently, remaining 25 sales + 1 petty payout commit
    fakeNow += 120_000;
    await service.syncEngine.pushOutboxOnce();
    expect(service.getSyncStatus().pending).toBe(0);
    expect(service.getSyncStatus().deadLetters).toBe(0);
    expect(await db.order.count({ where: { shiftId } })).toBe(50);

    // Verify exact stock: 25 * 750 = 18750 loose; 25 * 1000 = 25000 unit
    const looseAfter = await db.product.findUniqueOrThrow({ where: { id: prodLoose } });
    const unitAfter = await db.product.findUniqueOrThrow({ where: { id: prodUnit } });
    expect(looseAfter.stockMilli).toBe(100_000 - 18_750);
    expect(unitAfter.stockMilli).toBe(100_000 - 25_000);

    // Verify drawer cash: opening 10000 + 50 * 5000 CASH - 1500 PETTY = 258500
    const shiftAfter = await db.shift.findUniqueOrThrow({ where: { id: shiftId } });
    expect(shiftAfter.expectedCash).toBe(258_500);

    // Verify zero reconcile drift across all ledgers for this test's entities
    const testOrderIds = new Set((await db.order.findMany({ where: { shiftId }, select: { id: true } })).map(o => o.id));
    const ownedIds = new Set([shiftId, prodLoose, prodUnit, ...testOrderIds]);
    const drifts = (await runReconcile(db)).filter(d => ownedIds.has(d.id));
    expect(drifts).toEqual([]);

    service.close();
  }, 60_000);

  it("rejects mismatched cashier, expired, and revoked grants; accepts late closed-shift sale with audit entry", async () => {
    state.user = null;

    // 1. Grant for cashier A cannot be used to replay as cashier B
    const mismatchRes = await createSale(
      post(
        {
          terminalId,
          shiftId,
          cashierId: cashierB.id,
          offlineGrant: grantA,
          idempotencyKey: randomUUID(),
          isOffline: true,
          offlineInvoiceNumber: "CH/26-27/000060",
          createdAtClient: new Date().toISOString(),
          lines: [{ productId: prodUnit, qtyMilli: 1000 }],
          payments: [{ method: "CASH", amount: 5000, tenderedAmount: 5000 }],
        },
        { "X-Terminal-Token": terminalToken },
      ),
    );
    expect(mismatchRes.status).toBe(403);

    // 2. Expired grant is rejected
    const expiredGrant = offlineGrant(
      { terminalId, shiftId, cashierId: cashierA.id },
      terminalToken,
      Date.now() - 60_000,
    );
    const expiredRes = await createSale(
      post(
        {
          terminalId,
          shiftId,
          cashierId: cashierA.id,
          offlineGrant: expiredGrant,
          idempotencyKey: randomUUID(),
          isOffline: true,
          offlineInvoiceNumber: "CH/26-27/000061",
          createdAtClient: new Date().toISOString(),
          lines: [{ productId: prodUnit, qtyMilli: 1000 }],
          payments: [{ method: "CASH", amount: 5000, tenderedAmount: 5000 }],
        },
        { "X-Terminal-Token": terminalToken },
      ),
    );
    expect(expiredRes.status).toBe(403);

    // 3. Revoked grant (deactivated cashier) is rejected
    await db.user.update({ where: { id: cashierA.id }, data: { isActive: false } });
    const revokedRes = await createSale(
      post(
        {
          terminalId,
          shiftId,
          cashierId: cashierA.id,
          offlineGrant: grantA,
          idempotencyKey: randomUUID(),
          isOffline: true,
          offlineInvoiceNumber: "CH/26-27/000062",
          createdAtClient: new Date().toISOString(),
          lines: [{ productId: prodUnit, qtyMilli: 1000 }],
          payments: [{ method: "CASH", amount: 5000, tenderedAmount: 5000 }],
        },
        { "X-Terminal-Token": terminalToken },
      ),
    );
    expect(revokedRes.status).toBe(403);
    await db.user.update({ where: { id: cashierA.id }, data: { isActive: true } });

    // 4. Close the shift, then replay a late offline sale -> accepted with pos.offline_closed_shift audit
    state.user = cashierA;
    const closeRes = await closeShift(
      post({
        terminalId,
        shiftId,
        countedCash: [{ denom: 500, count: 517 }], // 258500
      }),
    );
    expect(closeRes.status).toBe(200);

    state.user = null;
    const lateRes = await createSale(
      post(
        {
          terminalId,
          shiftId,
          cashierId: cashierA.id,
          offlineGrant: grantA,
          idempotencyKey: randomUUID(),
          isOffline: true,
          offlineInvoiceNumber: "CH/26-27/000063",
          createdAtClient: new Date(Date.now() - 30_000).toISOString(),
          lines: [{ productId: prodUnit, qtyMilli: 1000 }],
          payments: [{ method: "CASH", amount: 5000, tenderedAmount: 5000 }],
        },
        { "X-Terminal-Token": terminalToken },
      ),
    );
    expect(lateRes.status).toBe(201);
    const lateOrder = await lateRes.json();

    const auditCount = await db.auditLog.count({
      where: { entityId: lateOrder.id, action: "pos.offline_closed_shift" },
    });
    expect(auditCount).toBe(1);

    // Zero drift even after late closed-shift posting
    const testOrderIds = new Set((await db.order.findMany({ where: { shiftId }, select: { id: true } })).map(o => o.id));
    const ownedIds = new Set([shiftId, prodLoose, prodUnit, ...testOrderIds]);
    const drifts = (await runReconcile(db)).filter(d => ownedIds.has(d.id));
    expect(drifts).toEqual([]);
  }, 30_000);
});
