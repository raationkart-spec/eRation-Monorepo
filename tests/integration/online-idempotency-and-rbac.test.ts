import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST as createOnlineOrder } from "@/app/api/orders/route";
import { POST as adjustInventory } from "@/app/api/admin/inventory/adjust/route";
import { GET as getOnlineQueue } from "@/app/api/admin/pos/online-queue/route";

vi.mock("@/lib/auth", () => ({
  auth: vi.fn(),
}));

const mockState = {
  users: {} as Record<string, any>,
  products: {} as Record<string, any>,
  idempotencyKeys: {} as Record<string, any>,
  movements: [] as any[],
  orders: [] as any[],
  seq: 0,
};

vi.mock("@/lib/db", () => {
  const txMock: any = {
    idempotencyKey: {
      findUnique: vi.fn(async ({ where }: any) => mockState.idempotencyKeys[where.key] || null),
      create: vi.fn(async ({ data }: any) => {
        if (mockState.idempotencyKeys[data.key]) {
          const err: any = new Error("Unique constraint failed");
          err.code = "P2002";
          throw err;
        }
        mockState.idempotencyKeys[data.key] = { ...data };
        return mockState.idempotencyKeys[data.key];
      }),
      update: vi.fn(async ({ where, data }: any) => {
        mockState.idempotencyKeys[where.key] = {
          ...mockState.idempotencyKeys[where.key],
          ...data,
        };
        return mockState.idempotencyKeys[where.key];
      }),
    },
    product: {
      findMany: vi.fn(async ({ where }: any) => {
        const ids: string[] = where?.id?.in || [];
        return ids.map((id) => mockState.products[id]).filter(Boolean);
      }),
      findUnique: vi.fn(async ({ where }: any) => mockState.products[where.id] || null),
      findUniqueOrThrow: vi.fn(async ({ where }: any) => mockState.products[where.id]),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const p = mockState.products[where.id];
        if (!p) return { count: 0 };
        const dec = data.stockMilli?.decrement || 0;
        if (p.stockMilli >= (where.stockMilli?.gte ?? 0)) {
          p.stockMilli -= dec;
          return { count: 1 };
        }
        return { count: 0 };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const p = mockState.products[where.id];
        if (p && data.stockMilli?.increment) p.stockMilli += data.stockMilli.increment;
        return p;
      }),
    },
    orderSequence: {
      upsert: vi.fn(async () => {
        mockState.seq += 1;
        return { prefix: "QC-20261216", currentVal: mockState.seq };
      }),
    },
    order: {
      create: vi.fn(async ({ data }: any) => {
        const created = {
          id: `ord_${mockState.orders.length + 1}`,
          ...data,
          items: data.items?.create || [],
          statusHistory: data.statusHistory?.create || [],
          createdAt: new Date(),
        };
        mockState.orders.push(created);
        return created;
      }),
    },
    stockMovement: {
      createMany: vi.fn(async ({ data }: any) => {
        mockState.movements.push(...data);
        return { count: data.length };
      }),
    },
  };

  return {
    db: {
      user: {
        findUnique: vi.fn(async ({ where }: any) => mockState.users[where.id] || null),
        findFirst: vi.fn(async () => null),
      },
      serviceablePincode: {
        findMany: vi.fn(async () => [{ pincode: "734001" }]),
      },
      storeConfig: {
        findUnique: vi.fn(async () => ({
          id: "default",
          deliveryFee: 3900,
          freeDeliveryThreshold: 39900,
          platformFee: 200,
        })),
      },
      idempotencyKey: txMock.idempotencyKey,
      order: {
        findMany: vi.fn(async () => mockState.orders),
      },
      $transaction: vi.fn(async (cb: any) => cb(txMock)),
    },
  };
});

import { auth } from "@/lib/auth";

describe("Online Order Idempotency, Ledger & RBAC Integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.users = {
      admin_1: { id: "admin_1", role: "ADMIN", isActive: true, name: "Owner" },
      mgr_1: { id: "mgr_1", role: "MANAGER", isActive: true, name: "Manager" },
      cash_1: { id: "cash_1", role: "CASHIER", isActive: true, name: "Cashier" },
    };
    mockState.products = {
      prod_rice: {
        id: "prod_rice",
        name: "Basmati Rice",
        unit: "1kg",
        emoji: "🍚",
        imageUrl: null,
        price: 12000,
        mrp: 14000,
        stockMilli: 10000,
        isActive: true,
        categorySlug: "staples",
        itemCode: "RICE1KG",
      },
    };
    mockState.idempotencyKeys = {};
    mockState.movements = [];
    mockState.orders = [];
    mockState.seq = 0;
    vi.mocked(auth).mockResolvedValue(null as any);
  });

  const makeOnlinePayload = (overrides: Record<string, any> = {}) => ({
    items: [{ productId: "prod_rice", quantity: 2 }],
    address: { line1: "Sevoke Road", city: "Siliguri", state: "WB", pincode: "734001" },
    paymentMethod: "COD",
    customerName: "Anish",
    customerPhone: "9876543210",
    channel: "ONLINE_MOBILE",
    ...overrides,
  });

  it("rejects non-COD online payment methods with 400", async () => {
    const req = new NextRequest("http://localhost:3000/api/orders", {
      method: "POST",
      body: JSON.stringify(makeOnlinePayload({ paymentMethod: "RAZORPAY" })),
    });
    const res = await createOnlineOrder(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("Cash on Delivery");
  });

  it("replays identical online order on duplicate Idempotency-Key without double stock deduction", async () => {
    const key = "mob_test_idemp_001";
    const req1 = new NextRequest("http://localhost:3000/api/orders", {
      method: "POST",
      headers: { "Idempotency-Key": key },
      body: JSON.stringify(makeOnlinePayload()),
    });
    const res1 = await createOnlineOrder(req1);
    expect(res1.status).toBe(201);
    expect(mockState.products.prod_rice.stockMilli).toBe(8000);
    expect(mockState.movements).toHaveLength(1);
    expect(mockState.movements[0].type).toBe("SALE_ONLINE");

    // Duplicate retry with same key & payload
    const req2 = new NextRequest("http://localhost:3000/api/orders", {
      method: "POST",
      headers: { "Idempotency-Key": key },
      body: JSON.stringify(makeOnlinePayload()),
    });
    const res2 = await createOnlineOrder(req2);
    expect(res2.status).toBe(201);
    expect(res2.headers.get("X-Idempotent-Replay")).toBe("true");
    // Stock was NOT deducted twice and no second order was created!
    expect(mockState.products.prod_rice.stockMilli).toBe(8000);
    expect(mockState.orders).toHaveLength(1);
  });

  it("returns 409 Conflict when online Idempotency-Key is reused with different cart", async () => {
    const key = "mob_test_idemp_002";
    const req1 = new NextRequest("http://localhost:3000/api/orders", {
      method: "POST",
      headers: { "Idempotency-Key": key },
      body: JSON.stringify(makeOnlinePayload()),
    });
    await createOnlineOrder(req1);

    const req2 = new NextRequest("http://localhost:3000/api/orders", {
      method: "POST",
      headers: { "Idempotency-Key": key },
      body: JSON.stringify(
        makeOnlinePayload({ items: [{ productId: "prod_rice", quantity: 5 }] })
      ),
    });
    const res2 = await createOnlineOrder(req2);
    expect(res2.status).toBe(409);
  });

  it("allows MANAGER to adjust inventory and rejects CASHIER with 403", async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: "cash_1", role: "CASHIER" } } as any);
    const cashierReq = new NextRequest("http://localhost:3000/api/admin/inventory/adjust", {
      method: "POST",
      body: JSON.stringify({
        productId: "prod_rice",
        delta: 10,
        type: "RESTOCK_PURCHASE",
        reason: "Supplier batch",
      }),
    });
    const cashierRes = await adjustInventory(cashierReq);
    expect(cashierRes.status).toBe(403);

    vi.mocked(auth).mockResolvedValue({ user: { id: "mgr_1", role: "MANAGER" } } as any);
    const mgrReq = new NextRequest("http://localhost:3000/api/admin/inventory/adjust", {
      method: "POST",
      body: JSON.stringify({
        productId: "prod_rice",
        delta: 10,
        type: "RESTOCK_PURCHASE",
        reason: "Supplier batch",
      }),
    });
    const mgrRes = await adjustInventory(mgrReq);
    expect(mgrRes.status).toBe(200);
    expect(mockState.products.prod_rice.stockMilli).toBe(20000);
  });

  it("returns canAcceptAndPrint=false for CASHIER and true for MANAGER on online queue", async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: "cash_1", role: "CASHIER" } } as any);
    const cashRes = await getOnlineQueue();
    expect(cashRes.status).toBe(200);
    const cashBody = await cashRes.json();
    expect(cashBody.canAcceptAndPrint).toBe(false);

    vi.mocked(auth).mockResolvedValue({ user: { id: "mgr_1", role: "MANAGER" } } as any);
    const mgrRes = await getOnlineQueue();
    expect(mgrRes.status).toBe(200);
    const mgrBody = await mgrRes.json();
    expect(mgrBody.canAcceptAndPrint).toBe(true);
  });
});
