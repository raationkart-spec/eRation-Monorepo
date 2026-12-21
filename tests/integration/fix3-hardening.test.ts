import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { Role } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { normalizePermissionList } from "@/lib/auth/permissions";
import { runReconcile } from "@/lib/integrity/reconcile";
import { POST as pair } from "@/app/api/admin/pos/terminals/pair/route";
import { POST as reserveInvoiceBlock } from "@/app/api/admin/pos/terminals/[id]/invoice-block/route";
import { PUT as putPermissions } from "@/app/api/admin/staff/[id]/permissions/route";
import { GET as getOrders } from "@/app/api/orders/route";

const { state } = vi.hoisted(() => ({
  state: { user: null as null | { id: string; name: string; role: Role } },
}));

vi.mock("@/lib/authGuard", async () => {
  const { NextResponse } = await import("next/server");
  return {
    assertAuthorizedRoles: async (roles?: string[]) =>
      state.user && (!roles || roles.includes(state.user.role))
        ? { authorized: true, user: state.user }
        : { authorized: false, response: NextResponse.json({ error: "Authentication required" }, { status: 401 }) },
  };
});
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return { db: new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL }) };
});

const url = process.env.TEST_DATABASE_URL;
const localDb = url ? new URL(url) : null;
const safe = localDb && ["localhost", "127.0.0.1"].includes(localDb.hostname) && !/prod/i.test(localDb.pathname) && localDb.pathname !== "/postgres" && localDb.pathname !== "/";

const marker = `fix3-${randomUUID()}`;
const admin = { id: `${marker}-A`, name: "Admin", role: "ADMIN" as Role };
const manager = { id: `${marker}-M`, name: "Mgr", role: "MANAGER" as Role };
const req = (body: object, headers: Record<string, string> = {}) =>
  new NextRequest("http://localhost/", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("permission list normalisation", () => {
  it("accepts known grants/revokes and rejects unknown", () => {
    expect(normalizePermissionList(["pos.void", "!pos.sale", "pos.void"])).toEqual(["!pos.sale", "pos.void"]);
    expect(normalizePermissionList(["pos.sale", "!pos.sale"])).toEqual(["!pos.sale"]);
    expect(normalizePermissionList(["made.up"])).toBeNull();
    expect(normalizePermissionList("pos.sale")).toBeNull();
  });
});

describe("legacy mobile order list", () => {
  it("tokenless GET /api/orders tells the app to update", async () => {
    const res = await getOrders(new NextRequest("http://localhost/api/orders?email=a@b.c"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Please update the Semart app to see your orders", updateRequired: true });
  });
});

describe.skipIf(!safe)("invoice block abuse limits, staff permissions, RECONCILE_SINCE", () => {
  let terminalId: string;
  let token: string;
  const call = (body: object) =>
    reserveInvoiceBlock(req(body, { "X-Terminal-Token": token }), { params: Promise.resolve({ id: terminalId }) });

  beforeAll(async () => {
    await db.user.createMany({ data: [admin, manager] });
    await db.storeConfig.create({ data: { id: marker, posInvoicePrefix: "F3" } });
    state.user = admin;
    const created = await (await pair(req({ action: "create", name: "T", storeId: marker }))).json();
    terminalId = created.terminal.id;
    state.user = null;
    token = (await (await pair(req({ action: "exchange", code: created.code, deviceFingerprint: `${marker}-fp` }))).json()).token;
  });
  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { OR: [{ entityId: terminalId }, { actorId: admin.id }] } });
  });

  it("caps size at 500, refuses while >50 unused, rate-limits 10/day", async () => {
    expect((await call({ size: 501 })).status).toBe(400);
    expect((await call({ size: 200 })).status).toBe(201);
    expect((await call({ size: 200 })).status).toBe(409);
    // burn the block down to 10 unused, then repeat to hit the daily cap
    for (let i = 0; i < 9; i++) {
      await db.terminal.update({ where: { id: terminalId }, data: { offlineBlockNext: { increment: 0 } } });
      const t = await db.terminal.findUniqueOrThrow({ where: { id: terminalId } });
      await db.terminal.update({ where: { id: terminalId }, data: { offlineBlockNext: t.offlineBlockEnd! - 5 } });
      expect((await call({ size: 10 })).status).toBe(201);
    }
    const t = await db.terminal.findUniqueOrThrow({ where: { id: terminalId } });
    await db.terminal.update({ where: { id: terminalId }, data: { offlineBlockNext: t.offlineBlockEnd! - 5 } });
    expect((await call({ size: 10 })).status).toBe(429);
  });

  it("PUT staff permissions: ADMIN only, validated, audited", async () => {
    const ctx = { params: Promise.resolve({ id: manager.id }) };
    state.user = manager;
    expect((await putPermissions(req({ permissions: ["pos.void"] }), ctx)).status).toBe(401);
    state.user = admin;
    expect((await putPermissions(req({ permissions: ["nope"] }), ctx)).status).toBe(400);
    const ok = await putPermissions(req({ permissions: ["pos.void", "!pos.sale"] }), ctx);
    expect(ok.status).toBe(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: manager.id } })).permissions).toEqual(["!pos.sale", "pos.void"]);
    expect(await db.auditLog.count({ where: { action: "staff.permissions.update", entityId: manager.id } })).toBe(1);
  });

  it("RECONCILE_SINCE hides pre-cutover payment drift", async () => {
    const id = `${marker}-order`;
    await db.order.create({
      data: { id, orderNumber: id, customerName: "x", customerPhone: "1", addressLine: "a", total: 500, subtotal: 500, deliveryFee: 0, paymentStatus: "COLLECTED", createdAt: new Date("2020-01-01") },
    });
    if (!(await db.order.findUnique({ where: { id } }))) throw new Error("order fixture could not be created");
    const old = process.env.RECONCILE_SINCE;
    try {
      delete process.env.RECONCILE_SINCE;
      expect((await runReconcile()).some(r => r.id === id)).toBe(true);
      process.env.RECONCILE_SINCE = "2025-01-01T00:00:00Z";
      expect((await runReconcile()).some(r => r.id === id)).toBe(false);
    } finally {
      if (old === undefined) delete process.env.RECONCILE_SINCE; else process.env.RECONCILE_SINCE = old;
      await db.order.delete({ where: { id } });
    }
  });
});
