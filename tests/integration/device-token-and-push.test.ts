import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { POST as registerDeviceToken, DELETE as deleteDeviceToken } from "@/app/api/user/device-token/route";
import { PATCH as patchOrderStatus } from "@/app/api/admin/orders/[id]/status/route";
import { GET as getConfig } from "@/app/api/config/route";

const testId = vi.hoisted(() => `push-${crypto.randomUUID().slice(0, 8)}`);
const requesterMock = vi.hoisted(() => ({
  current: null as null | { id: string; role: string; isStaff: boolean },
}));
const staffMock = vi.hoisted(() => ({
  id: "",
  role: "ADMIN",
}));

vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return { db: new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL }) };
});

vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

vi.mock("@/lib/orders/access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/orders/access")>();
  return {
    ...actual,
    resolveRequester: async () => requesterMock.current,
  };
});

vi.mock("@/lib/authGuard", () => ({
  assertAuthorizedRoles: vi.fn(async () => ({
    authorized: true,
    user: staffMock,
  })),
}));

const url = process.env.TEST_DATABASE_URL;
const safe = !!url && !/prod/i.test(url) && /localhost|127\.0\.0\.1|test/i.test(url);

describe.skipIf(!safe)("DeviceToken API & Order Status Push Integration", () => {
  let userAId = "";
  let userBId = "";
  let orderId = "";
  const token1 = `ExponentPushToken[${testId}-1]`;
  const token2 = `ExponentPushToken[${testId}-2]`;
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    const userA = await db.user.create({
      data: { email: `${testId}-a@example.com`, name: "Push User A", role: "CUSTOMER" },
    });
    const userB = await db.user.create({
      data: { email: `${testId}-b@example.com`, name: "Push User B", role: "CUSTOMER" },
    });
    userAId = userA.id;
    userBId = userB.id;
    staffMock.id = userB.id;

    const order = await db.order.create({
      data: {
        orderNumber: `QC-${testId}`,
        userId: userAId,
        channel: "ONLINE_MOBILE",
        status: "PLACED",
        paymentMethod: "COD",
        paymentStatus: "PENDING",
        subtotal: 10000,
        deliveryFee: 0,
        platformFee: 0,
        discount: 0,
        total: 10000,
        customerName: "Push User A",
        customerPhone: "9800000000",
        addressLine: "Siliguri",
      },
    });
    orderId = order.id;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    requesterMock.current = null;
  });

  afterAll(async () => {
    await db.deviceToken.deleteMany({ where: { userId: { in: [userAId, userBId] } } });
    await db.orderStatusHistory.deleteMany({ where: { orderId } });
    await db.order.deleteMany({ where: { id: orderId } });
    await db.user.deleteMany({ where: { id: { in: [userAId, userBId] } } });
    await db.$disconnect();
  });

  it("requires auth on POST and DELETE /api/user/device-token", async () => {
    const resPost = await registerDeviceToken(
      new NextRequest("http://localhost/api/user/device-token", {
        method: "POST",
        body: JSON.stringify({ expoPushToken: token1, platform: "android" }),
      })
    );
    expect(resPost.status).toBe(401);

    const resDel = await deleteDeviceToken(
      new NextRequest("http://localhost/api/user/device-token", { method: "DELETE" })
    );
    expect(resDel.status).toBe(401);
  });

  it("upserts device token, reassigns on new user, and deletes on logout", async () => {
    requesterMock.current = { id: userAId, role: "CUSTOMER", isStaff: false };
    const res1 = await registerDeviceToken(
      new NextRequest("http://localhost/api/user/device-token", {
        method: "POST",
        body: JSON.stringify({ expoPushToken: token1, platform: "android" }),
      })
    );
    expect(res1.status).toBe(200);

    let row = await db.deviceToken.findUnique({ where: { expoPushToken: token1 } });
    expect(row?.userId).toBe(userAId);

    // Re-register same token as user B (e.g. shared device)
    requesterMock.current = { id: userBId, role: "CUSTOMER", isStaff: false };
    const res2 = await registerDeviceToken(
      new NextRequest("http://localhost/api/user/device-token", {
        method: "POST",
        body: JSON.stringify({ expoPushToken: token1, platform: "android" }),
      })
    );
    expect(res2.status).toBe(200);
    row = await db.deviceToken.findUnique({ where: { expoPushToken: token1 } });
    expect(row?.userId).toBe(userBId);

    // Delete on logout
    const resDel = await deleteDeviceToken(
      new NextRequest("http://localhost/api/user/device-token", {
        method: "DELETE",
        body: JSON.stringify({ expoPushToken: token1 }),
      })
    );
    expect(resDel.status).toBe(200);
    row = await db.deviceToken.findUnique({ where: { expoPushToken: token1 } });
    expect(row).toBeNull();
  });

  it("dispatches push on order status change and removes DeviceNotRegistered tokens", async () => {
    await db.deviceToken.create({
      data: { userId: userAId, expoPushToken: token2, platform: "android" },
    });

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [{ status: "error", details: { error: "DeviceNotRegistered" } }],
        }),
        { status: 200 }
      )
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await patchOrderStatus(
      new NextRequest(`http://localhost/api/admin/orders/${orderId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "CONFIRMED" }),
      }),
      { params: Promise.resolve({ id: orderId }) }
    );
    expect(res.status).toBe(200);

    // Wait briefly for fire-and-forget push dispatch to settle
    await new Promise((r) => setTimeout(r, 150));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const removed = await db.deviceToken.findUnique({ where: { expoPushToken: token2 } });
    expect(removed).toBeNull();
  });

  it("returns minAppVersion from /api/config", async () => {
    process.env.MIN_APP_VERSION = "1.1.0";
    const res = await getConfig();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.minAppVersion).toBe("1.1.0");
    delete process.env.MIN_APP_VERSION;
  });
});
