import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { signMobileToken } from "@/lib/auth/mobileToken";
import { redeemCouponAtomic } from "@/lib/coupon";

vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

const state = vi.hoisted(() => ({
  users: {} as Record<string, any>,
  orders: {} as Record<string, any>,
  created: [] as any[],
  config: null as any,
  coupon: null as any,
  restoreCalls: 0,
}));

vi.mock("@/lib/inventory/concurrency", async () => {
  const actual = await vi.importActual<any>("@/lib/inventory/concurrency");
  return {
    ...actual,
    restoreInventoryAtomic: vi.fn(async () => {
      state.restoreCalls++;
    }),
    deductInventoryAtomic: vi.fn(async (_tx: any, items: any[]) => ({
      aggregatedItems: actual.aggregateItemRequests(items),
      products: new Map(
        items.map((i) => [
          i.productId,
          { id: i.productId, name: "DB Name", unit: "1 kg", emoji: null, price: 5000, mrp: 6000, stockMilli: 50000 },
        ])
      ),
    })),
  };
});
vi.mock("@/lib/inventory/ledger", () => ({ recordStockMovements: vi.fn(async () => {}) }));
vi.mock("@/lib/orderNumber", () => ({ generateOrderNumber: vi.fn(async () => "QC-1") }));

vi.mock("@/lib/db", () => {
  const db: any = {
    user: {
      findUnique: vi.fn(async ({ where }: any) => state.users[where.id] ?? null),
      update: vi.fn(async () => ({})),
    },
    order: {
      findMany: vi.fn(async ({ where }: any) =>
        Object.values(state.orders).filter((o: any) => !where.userId || o.userId === where.userId)
      ),
      findUnique: vi.fn(async ({ where }: any) => state.orders[where.id] ?? null),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const o = state.orders[where.id];
        if (!o || !where.status.in.includes(o.status)) return { count: 0 };
        Object.assign(o, data);
        return { count: 1 };
      }),
      update: vi.fn(async ({ where, data }: any) => ({ ...state.orders[where.id], ...data, items: [], statusHistory: [] })),
      create: vi.fn(async ({ data }: any) => {
        const o = { id: "new1", ...data, statusHistory: [] };
        state.created.push(o);
        return o;
      }),
    },
    coupon: {
      findUnique: vi.fn(async () => state.coupon),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const c = state.coupon;
        if (!c || (where.usedCount && !(c.usedCount < where.usedCount.lt))) return { count: 0 };
        c.usedCount += data.usedCount.increment;
        return { count: 1 };
      }),
    },
    payment: { updateMany: vi.fn(async () => ({ count: 0 })) },
    serviceablePincode: { findMany: vi.fn(async () => [{ pincode: "734001" }]) },
    storeConfig: { findUnique: vi.fn(async () => state.config) },
    $transaction: vi.fn(async (cb: any) => cb(db)),
  };
  return { db };
});

import { GET as listOrders, POST as createOrder } from "@/app/api/orders/route";
import { GET as getOrder } from "@/app/api/orders/[id]/route";
import { POST as cancelOrder } from "@/app/api/orders/[id]/cancel/route";
import { GET as getTokens } from "@/app/api/user/tokens/route";

const bearer = (id: string, role = "CUSTOMER") => ({
  authorization: `Bearer ${signMobileToken({ id, role })}`,
});
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (url: string, init: any = {}) => new NextRequest(`http://localhost${url}`, init);

function seedOrder(over: any = {}) {
  state.orders.o1 = {
    id: "o1", orderNumber: "QC-9", userId: "userB", accessToken: null, status: "PLACED",
    paymentStatus: "PENDING", items: [{ productId: "p1", quantity: 1, qtyMilli: 1000 }], tokensEarned: 0,
    tokensRedeemed: 0, couponCode: null, ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.orders = {};
  state.created = [];
  state.restoreCalls = 0;
  state.config = null;
  state.coupon = null;
  state.users = {
    userA: { id: "userA", role: "CUSTOMER", isActive: true },
    userB: { id: "userB", role: "CUSTOMER", isActive: true },
    fake: { id: "fake", role: "CUSTOMER", isActive: true },
    staff: { id: "staff", role: "MANAGER", isActive: true },
  };
});

describe("GET /api/orders / tokens require authentication", () => {
  it("rejects unauthenticated ?phone= lookup with 401", async () => {
    seedOrder();
    const res = await listOrders(req("/api/orders?phone=9"));
    expect(res.status).toBe(401);
  });
  it("rejects unauthenticated ?email= token lookup with 401", async () => {
    const res = await getTokens(req("/api/user/tokens?email=a@b.c"));
    expect(res.status).toBe(401);
  });
  it("ignores role claim in the token; role comes from the DB", async () => {
    seedOrder();
    // token claims ADMIN but DB says CUSTOMER
    const res = await listOrders(req("/api/orders", { headers: bearer("userA", "ADMIN") }));
    const data = await res.json();
    expect(data.orders).toHaveLength(0);
  });
  it("staff verified in DB can list all orders", async () => {
    seedOrder();
    const res = await listOrders(req("/api/orders", { headers: bearer("staff", "CUSTOMER") }));
    expect((await res.json()).orders).toHaveLength(1);
  });
});

describe("order ownership", () => {
  it("user A cannot read user B's order", async () => {
    seedOrder();
    const res = await getOrder(req("/api/orders/o1", { headers: bearer("userA") }), ctx("o1"));
    expect(res.status).toBe(404);
  });
  it("owner can read, and accessToken is never exposed", async () => {
    seedOrder();
    const res = await getOrder(req("/api/orders/o1", { headers: bearer("userB") }), ctx("o1"));
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toContain("accessToken");
  });
  it("user A cannot cancel user B's order", async () => {
    seedOrder();
    const res = await cancelOrder(req("/api/orders/o1/cancel", { method: "POST", headers: bearer("userA") }), ctx("o1"));
    expect(res.status).toBe(404);
    expect(state.orders.o1.status).toBe("PLACED");
    expect(state.restoreCalls).toBe(0);
  });
  it("phone/email in cancel body no longer grants access", async () => {
    seedOrder({ userId: null, accessToken: "tok", customerPhone: "9876543210" });
    const res = await cancelOrder(
      req("/api/orders/o1/cancel", { method: "POST", body: JSON.stringify({ phone: "9876543210" }) }),
      ctx("o1")
    );
    expect(res.status).toBe(401);
  });
  it("guest order needs the correct accessToken", async () => {
    seedOrder({ userId: null, accessToken: "a".repeat(64) });
    const none = await getOrder(req("/api/orders/o1"), ctx("o1"));
    expect(none.status).toBe(401);
    const bad = await getOrder(req("/api/orders/o1", { headers: { "x-order-access-token": "b".repeat(64) } }), ctx("o1"));
    expect(bad.status).toBe(404);
    const ok = await getOrder(req("/api/orders/o1", { headers: { "x-order-access-token": "a".repeat(64) } }), ctx("o1"));
    expect(ok.status).toBe(200);
  });
});

describe("cancel is atomic", () => {
  it("two concurrent cancels restore stock exactly once; loser gets 409", async () => {
    seedOrder();
    // both requests pass the pre-check (read PLACED) before either claims the order
    const { db } = await import("@/lib/db");
    const snapshot = () => ({ ...state.orders.o1 });
    vi.mocked(db.order.findUnique).mockResolvedValueOnce(snapshot()).mockResolvedValueOnce(snapshot());
    const mk = () => cancelOrder(req("/api/orders/o1/cancel", { method: "POST", headers: bearer("userB") }), ctx("o1"));
    const [r1, r2] = await Promise.all([mk(), mk()]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    expect(state.restoreCalls).toBe(1);
  });
});

describe("coupon redemption guard", () => {
  it("never exceeds usageLimit", async () => {
    state.coupon = { id: "c1", usageLimit: 1, usedCount: 0, isActive: true };
    const { db } = await import("@/lib/db");
    expect(await redeemCouponAtomic(db as any, state.coupon)).toBe(true);
    expect(await redeemCouponAtomic(db as any, state.coupon)).toBe(false);
    expect(state.coupon.usedCount).toBe(1);
  });
  it("unlimited coupons always redeem", async () => {
    state.coupon = { id: "c1", usageLimit: null, usedCount: 5, isActive: true };
    const { db } = await import("@/lib/db");
    expect(await redeemCouponAtomic(db as any, state.coupon)).toBe(true);
  });
});

describe("POST /api/orders guards", () => {
  const body = (over: any = {}) => ({
    items: [{ productId: "p1", quantity: 2, name: "HACKED", unit: "x", emoji: "💣" }],
    address: { line1: "1 Road", city: "Siliguri", state: "WB", pincode: "734001" },
    customerName: "Guest",
    customerPhone: "9876543210",
    customerEmail: "userb@example.com",
    ...over,
  });
  const post = (b: any, headers: any = {}) =>
    createOrder(req("/api/orders", { method: "POST", headers, body: JSON.stringify(b) }));

  it("guest order is not attached to an existing user, gets a 32-byte token, and uses DB item names", async () => {
    state.users.byEmail = { id: "byEmail", email: "userb@example.com" };
    const res = await post(body());
    expect(res.status).toBe(201);
    const created = state.created[0];
    expect(created.userId).toBeNull();
    expect(created.accessToken).toMatch(/^[0-9a-f]{64}$/);
    expect(created.items.create[0].name).toBe("DB Name");
    expect(created.items.create[0].emoji).not.toBe("💣");
  });
  it("authenticated order is attached to the caller and has no guest token", async () => {
    const res = await post(body(), bearer("userA"));
    expect(res.status).toBe(201);
    expect(state.created[0].userId).toBe("userA");
    expect(state.created[0].accessToken).toBeNull();
  });
  it("rejects when store is closed", async () => {
    state.config = { isStoreOpen: false };
    expect((await post(body())).status).toBe(503);
  });
  it("enforces minOrderValue", async () => {
    state.config = { isStoreOpen: true, minOrderValue: 50000 };
    const res = await post(body());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Minimum order value/);
  });
  it("normalizes paymentMethod casing and rejects unknown values", async () => {
    expect((await post(body({ paymentMethod: "cod" }))).status).toBe(201);
    expect(state.created[0].paymentMethod).toBe("COD");
    expect((await post(body({ paymentMethod: "bitcoin" }))).status).toBe(400);
  });
  it("rejects an order when the coupon limit was reached concurrently", async () => {
    state.coupon = {
      id: "c1", code: "SAVE", discountType: "FLAT", discountValue: 100, minOrderValue: 0,
      maxDiscount: null, expiresAt: null, usageLimit: 1, usedCount: 0, isActive: true,
    };
    // read says there is room, but another request claims the last use first
    const { db } = await import("@/lib/db");
    vi.mocked(db.coupon.findUnique).mockResolvedValueOnce({ ...state.coupon });
    state.coupon.usedCount = 1;
    const res = await post(body({ couponCode: "save" }));
    expect(res.status).toBe(400);
    expect(state.coupon.usedCount).toBe(1);
    expect(state.created).toHaveLength(0);
  });
});
