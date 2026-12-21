import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST as createPosOrderHandler } from "@/app/api/admin/pos/orders/route";
import { GET as getReceiptHandler } from "@/app/api/admin/pos/orders/[id]/receipt/route";
import { GET as getRecentOrdersHandler } from "@/app/api/admin/pos/orders/recent/route";
import { PATCH as updateOrderStatusHandler } from "@/app/api/admin/orders/[id]/status/route";
import { POST as cancelCustomerOrderHandler } from "@/app/api/orders/[id]/cancel/route";

// Mock auth module
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(),
}));

// In-memory mock database state
let mockProducts: Record<string, any> = {};
let mockOrders: Record<string, any> = {};
let mockPayments: Record<string, any> = {};
let mockIdempotency: Record<string, any> = {};
let mockOrderSequences: Record<string, any> = {};

vi.mock("@/lib/db", () => {
  const mockDb: any = {
    product: {
      findUnique: vi.fn(async ({ where }) => mockProducts[where.id] || null),
      findUniqueOrThrow: vi.fn(async ({ where }) => mockProducts[where.id]),
      findMany: vi.fn(async ({ where }) => {
        if (where?.id?.in) {
          return where.id.in.map((id: string) => mockProducts[id]).filter(Boolean);
        }
        return Object.values(mockProducts);
      }),
      updateMany: vi.fn(async ({ where, data }) => {
        const prod = mockProducts[where.id];
        if (!prod) return { count: 0 };
        if (where.stockMilli?.gte !== undefined && prod.stockMilli < where.stockMilli.gte) {
          return { count: 0 };
        }
        if (data.stockMilli?.decrement) {
          prod.stockMilli -= data.stockMilli.decrement;
        }
        return { count: 1 };
      }),
      update: vi.fn(async ({ where, data }) => {
        const prod = mockProducts[where.id];
        if (prod && data.stockMilli?.increment) {
          prod.stockMilli += data.stockMilli.increment;
        }
        return prod;
      }),
    },
    user: {
      findUnique: vi.fn(async ({ where }) => {
        if (where.id?.includes("cust")) {
          return {
            id: where.id,
            name: "Test Customer",
            role: "CUSTOMER",
            isActive: true,
          };
        }
        return {
          id: where.id || "cashier_1",
          name: "Test Cashier",
          role: "CASHIER",
          isActive: true,
        };
      }),
      update: vi.fn(async ({ where, data }) => ({
        id: where.id,
        ...data,
      })),
    },
    order: {
      create: vi.fn(async ({ data }) => {
        const id = "ord_" + Math.random().toString(36).substring(2, 9);
        const orderRecord = {
          id,
          ...data,
          items: data.items.create,
          payments: [],
          statusHistory: data.statusHistory?.create || [],
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        mockOrders[id] = orderRecord;
        return orderRecord;
      }),
      findUnique: vi.fn(async ({ where }) => mockOrders[where.id] || null),
      findFirst: vi.fn(async ({ where }) => {
        if (where.OR) {
          for (const cond of where.OR) {
            if (cond.id && mockOrders[cond.id]) return mockOrders[cond.id];
            if (cond.orderNumber) {
              const found = Object.values(mockOrders).find(
                (o) => o.orderNumber === cond.orderNumber
              );
              if (found) return found;
            }
          }
        }
        return null;
      }),
      findMany: vi.fn(async () => Object.values(mockOrders)),
      // Conditional status claim used by cancel routes (atomic transition).
      updateMany: vi.fn(async ({ where, data }) => {
        const existing = mockOrders[where.id];
        if (!existing) return { count: 0 };
        const statusFilter = where.status;
        const allowed =
          statusFilter === undefined ||
          (typeof statusFilter === "string" && existing.status === statusFilter) ||
          (statusFilter?.in && statusFilter.in.includes(existing.status));
        if (!allowed) return { count: 0 };
        mockOrders[where.id] = { ...existing, ...data, updatedAt: new Date() };
        return { count: 1 };
      }),
      update: vi.fn(async ({ where, data }) => {
        const existing = mockOrders[where.id];
        if (!existing) throw new Error("Order not found");
        const updated = {
          ...existing,
          ...data,
          updatedAt: new Date(),
        };
        mockOrders[where.id] = updated;
        return updated;
      }),
    },
    payment: {
      create: vi.fn(async ({ data }) => {
        const id = "pay_" + Math.random().toString(36).substring(2, 9);
        const paymentRecord = {
          id,
          ...data,
          recordedBy: { id: data.recordedById, name: "Test Cashier" },
          paidAt: new Date(),
        };
        mockPayments[id] = paymentRecord;
        if (mockOrders[data.orderId]) {
          mockOrders[data.orderId].payments = [paymentRecord];
        }
        return paymentRecord;
      }),
      updateMany: vi.fn(async ({ where, data }) => {
        let count = 0;
        for (const pid of Object.keys(mockPayments)) {
          if (mockPayments[pid].orderId === where.orderId) {
            mockPayments[pid].status = data.status;
            count++;
          }
        }
        return { count };
      }),
    },
    idempotencyKey: {
      findUnique: vi.fn(async ({ where }) => mockIdempotency[where.key] || null),
      create: vi.fn(async ({ data }) => {
        if (mockIdempotency[data.key]) {
          const err: any = new Error("Unique constraint failed on the fields: (`key`)");
          err.code = "P2002";
          throw err;
        }
        mockIdempotency[data.key] = data;
        return data;
      }),
    },
    storeConfig: { findUnique: vi.fn(async () => null) },
    cashbookEntry: { create: vi.fn(async ({ data }) => data) },
    $queryRaw: vi.fn(async () => [{ prefix: "SM", start: 1, end: 1 }]),
    orderSequence: {
      upsert: vi.fn(async ({ where }) => {
        const current = (mockOrderSequences[where.prefix] || 0) + 1;
        mockOrderSequences[where.prefix] = current;
        return { prefix: where.prefix, currentVal: current };
      }),
    },
    coupon: {
      findUnique: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    $transaction: vi.fn(async (cb) => {
      // Transaction-scoped rollback simulation
      const txDecrements: Array<{ id: string; qty: number }> = [];
      const txClient: any = {
        ...mockDb,
        product: {
          ...mockDb.product,
          updateMany: vi.fn(async ({ where, data }) => {
            const prod = mockProducts[where.id];
            if (!prod) return { count: 0 };
            if (where.stockMilli?.gte !== undefined && prod.stockMilli < where.stockMilli.gte) {
              return { count: 0 };
            }
            if (data.stockMilli?.decrement) {
              prod.stockMilli -= data.stockMilli.decrement;
              txDecrements.push({ id: where.id, qty: data.stockMilli.decrement });
            }
            return { count: 1 };
          }),
        },
      };

      try {
        return await cb(txClient);
      } catch (err) {
        // Rollback decrements
        for (const item of txDecrements) {
          if (mockProducts[item.id]) {
            mockProducts[item.id].stockMilli += item.qty;
          }
        }
        throw err;
      }
    }),
  };

  return { db: mockDb };
});

import { auth } from "@/lib/auth";

describe("POS Orders Backend API & Cross-Channel Invariants", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockProducts = {
      prod_apple: {
        id: "prod_apple",
        name: "Shimla Apples",
        price: 12000, // ₹120.00
        mrp: 15000,
        stockMilli: 5000,
        isActive: true,
        unit: "1 kg",
        emoji: "🍎",
      },
      prod_milk: {
        id: "prod_milk",
        name: "Amul Milk",
        price: 3000, // ₹30.00
        mrp: 3000,
        stockMilli: 1000, // Limited stock for race test
        isActive: true,
        unit: "500 ml",
        emoji: "🥛",
      },
    };
    mockOrders = {};
    mockPayments = {};
    mockIdempotency = {};
    mockOrderSequences = {};

    const { db } = await import("@/lib/db");
    vi.mocked(db.idempotencyKey.findUnique).mockReset();
    vi.mocked(db.idempotencyKey.create).mockReset();
    (vi.mocked(db.idempotencyKey.findUnique) as any).mockImplementation(async ({ where }: any) => {
      return where?.key ? mockIdempotency[where.key] || null : null;
    });
    (vi.mocked(db.idempotencyKey.create) as any).mockImplementation(async ({ data }: any) => {
      if (mockIdempotency[data.key]) {
        const err: any = new Error("Unique constraint failed on the fields: (`key`)");
        err.code = "P2002";
        throw err;
      }
      mockIdempotency[data.key] = data;
      return data;
    });
  });

  describe("POST /api/admin/pos/orders", () => {
    it("rejects unauthenticated requests with 401", async () => {
      vi.mocked(auth).mockResolvedValue(null as any);

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        body: JSON.stringify({ items: [] }),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(401);
    });

    it("rejects CUSTOMER role with 403 forbidden", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cust_1", role: "CUSTOMER" },
      } as any);

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        body: JSON.stringify({ items: [] }),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(403);
    });

    it("rejects requests missing an Idempotency-Key with 400", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier Bob", role: "CASHIER" },
      } as any);

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        body: JSON.stringify({
          items: [{ productId: "prod_apple", quantity: 1 }],
          payment: { method: "CASH", tendered: 12000 },
        }),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Idempotency-Key is required");
    });

    it("successfully creates a POS order, decrements stock, records typed payment, and returns receipt", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier Bob", role: "CASHIER" },
      } as any);

      const payload = {
        idempotencyKey: "test_key_001",
        items: [{ productId: "prod_apple", quantity: 2 }],
        payment: {
          method: "CASH",
          tendered: 30000,
        },
        customer: { name: "Walk-in Buyer", phone: "9876543210" },
      };

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(201);
      const data = await res.json();

      expect(data.success).toBe(true);
      expect(data.order.orderNumber).toMatch(/^POS-\d{8}-\d{4}$/);
      expect(data.order.channel).toBe("POS");
      expect(data.order.status).toBe("DELIVERED");
      expect(data.order.paymentStatus).toBe("COLLECTED");
      expect(data.order.total).toBe(24000); // 2 * 12000

      // Typed payment amounts
      expect(data.payment.amount).toBe(24000);
      expect(data.payment.tendered).toBe(30000);
      expect(data.payment.changeDue).toBe(6000);

      // Stock was decremented from 5 to 3
      expect(mockProducts["prod_apple"].stockMilli).toBe(3000);

      // Receipt data contains escaped orderNumber and changeDue
      expect(data.receipt.orderNumber).toBe(data.order.orderNumber);
      expect(data.receipt.changeDue).toBe(6000);
    });

    it("rejects CASH underpayment with 400", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier Bob", role: "CASHIER" },
      } as any);

      const payload = {
        idempotencyKey: "underpay_test",
        items: [{ productId: "prod_apple", quantity: 1 }], // Total is 12000
        payment: {
          method: "CASH",
          tendered: 10000, // Underpayment: only ₹100 tendered for ₹120 bill
        },
      };

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("CASH payment requires tendered amount");
      expect(mockProducts["prod_apple"].stockMilli).toBe(5000); // Stock untouched
    });

    it("enforces idempotency: same key + same payload replays cached order without double decrementing", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier Bob", role: "CASHIER" },
      } as any);

      const payload = {
        idempotencyKey: "idemp_repeat_key",
        items: [{ productId: "prod_apple", quantity: 1 }],
        payment: { method: "CASH", tendered: 12000 },
      };

      // First request
      const req1 = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const res1 = await createPosOrderHandler(req1);
      expect(res1.status).toBe(201);
      expect(mockProducts["prod_apple"].stockMilli).toBe(4000);

      // Second duplicate request with identical key and payload
      const req2 = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const res2 = await createPosOrderHandler(req2);
      expect(res2.status).toBe(201);
      expect(res2.headers.get("X-Idempotent-Replay")).toBe("true");

      // Verify stock was NOT decremented again!
      expect(mockProducts["prod_apple"].stockMilli).toBe(4000);
    });

    it("enforces idempotency conflict: same key + different payload returns 409 Conflict", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier Bob", role: "CASHIER" },
      } as any);

      const payload1 = {
        idempotencyKey: "reuse_conflict_key",
        items: [{ productId: "prod_apple", quantity: 1 }],
        payment: { method: "CASH", tendered: 12000 },
      };

      const res1 = await createPosOrderHandler(
        new NextRequest("http://localhost:3000/api/admin/pos/orders", {
          method: "POST",
          body: JSON.stringify(payload1),
        })
      );
      expect(res1.status).toBe(201);

      // Same key, but different payload (different item quantity)
      const payload2 = {
        idempotencyKey: "reuse_conflict_key",
        items: [{ productId: "prod_apple", quantity: 2 }],
        payment: { method: "CASH", tendered: 24000 },
      };

      const res2 = await createPosOrderHandler(
        new NextRequest("http://localhost:3000/api/admin/pos/orders", {
          method: "POST",
          body: JSON.stringify(payload2),
        })
      );

      expect(res2.status).toBe(409);
      const data2 = await res2.json();
      expect(data2.error).toContain("different order payload");
    });

    it("handles concurrent checkout race condition cleanly: exactly one succeeds, second fails with 409", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier Bob", role: "CASHIER" },
      } as any);

      // prod_milk has stockMilli = 1
      const payload1 = {
        idempotencyKey: "race_user_1",
        items: [{ productId: "prod_milk", quantity: 1 }],
        payment: { method: "CASH", tendered: 3000 },
      };
      const payload2 = {
        idempotencyKey: "race_user_2",
        items: [{ productId: "prod_milk", quantity: 1 }],
        payment: { method: "UPI" },
      };

      const req1 = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        body: JSON.stringify(payload1),
      });
      const req2 = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        body: JSON.stringify(payload2),
      });

      const [res1, res2] = await Promise.all([
        createPosOrderHandler(req1),
        createPosOrderHandler(req2),
      ]);

      const statuses = [res1.status, res2.status];
      expect(statuses).toContain(201); // Exactly one succeeded
      expect(statuses).toContain(409); // Exactly one was rejected due to lack of stock

      // Remaining stock must be exactly 0
      expect(mockProducts["prod_milk"].stockMilli).toBe(0);
    });

    it("aggregates duplicate lines so duplicate lines and one aggregated line hash equivalently and replay", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier Bob", role: "CASHIER" },
      } as any);

      const idempotencyKey = "dup_line_test_key";
      // Request 1: two lines of 1 apple each
      const payload1 = {
        idempotencyKey,
        items: [
          { productId: "prod_apple", quantity: 1 },
          { productId: "prod_apple", quantity: 1 },
        ],
        payment: { method: "CASH", tendered: 24000 },
        customer: { name: "Ramesh Ghosh", phone: "9876543210" },
      };

      const res1 = await createPosOrderHandler(
        new NextRequest("http://localhost:3000/api/admin/pos/orders", {
          method: "POST",
          body: JSON.stringify(payload1),
        })
      );
      expect(res1.status).toBe(201);
      const data1 = await res1.json();

      // Request 2: identical key, but one aggregated line of 2 apples
      const payload2 = {
        idempotencyKey,
        items: [{ productId: "prod_apple", quantity: 2 }],
        payment: { method: "CASH", tendered: 24000 },
        customer: { name: "Ramesh Ghosh", phone: "9876543210" },
      };

      const res2 = await createPosOrderHandler(
        new NextRequest("http://localhost:3000/api/admin/pos/orders", {
          method: "POST",
          body: JSON.stringify(payload2),
        })
      );

      // Must NOT be 409 Conflict: semantic duplicate line aggregation produces the identical hash!
      expect(res2.status).toBe(201);
      expect(res2.headers.get("X-Idempotent-Replay")).toBe("true");
      const data2 = await res2.json();
      expect(data2.order.id).toBe(data1.order.id);
    });

    it("returns 409 Conflict when concurrent P2002 race winner has a different request hash", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier Bob", role: "CASHIER" },
      } as any);

      const raceKey = "p2002_diff_hash_race";
      const { db } = await import("@/lib/db");

      // Simulate a concurrent winner that inserted the key right after pre-check
      let findUniqueCallCount = 0;
      (vi.mocked(db.idempotencyKey.findUnique) as any).mockImplementation(async ({ where }: any) => {
        if (where?.key === raceKey) {
          findUniqueCallCount++;
          // First call (pre-check before tx): key not yet visible
          if (findUniqueCallCount === 1) return null;
          // Subsequent call (in P2002 catch block): winning record with a DIFFERENT payload hash
          return {
            key: raceKey,
            requestHash: "winning_different_hash_abc123",
            statusCode: 201,
            response: { success: true, order: { id: "ord_winning_cash" } },
          };
        }
        return where?.key ? mockIdempotency[where.key] || null : null;
      });

      // Force create inside tx to throw P2002 (simulating race)
      (vi.mocked(db.idempotencyKey.create) as any).mockImplementationOnce(async () => {
        const err: any = new Error("Unique constraint failed on the fields: (`key`)");
        err.code = "P2002";
        throw err;
      });

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        body: JSON.stringify({
          idempotencyKey: raceKey,
          items: [{ productId: "prod_apple", quantity: 1 }],
          payment: { method: "UPI" },
        }),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(409);
      const data = await res.json();
      expect(data.error).toContain("Idempotency-Key has already been used for a different order payload");
    });

    it("polls and returns replay when concurrent P2002 winner response becomes visible within bounded wait", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier Bob", role: "CASHIER" },
      } as any);

      const pendingKey = "p2002_pending_winner_success";
      const { db } = await import("@/lib/db");
      const { computePosRequestHash } = await import("@/lib/pos/idempotency");

      const items = [{ productId: "prod_apple", quantity: 1 }];
      const payment = { method: "CASH", tendered: 12000 };
      const expectedHash = computePosRequestHash(items, payment);

      let findCount = 0;
      (vi.mocked(db.idempotencyKey.findUnique) as any).mockImplementation(async ({ where }: any) => {
        if (where?.key === pendingKey) {
          findCount++;
          if (findCount === 1) return null; // pre-check
          if (findCount === 2) {
            // P2002 poll attempt 1: response is null (winner tx still in progress)
            return {
              key: pendingKey,
              requestHash: expectedHash,
              response: null,
              statusCode: 201,
            };
          }
          // P2002 poll attempt 2: response committed
          return {
            key: pendingKey,
            requestHash: expectedHash,
            response: { success: true, order: { id: "ord_winner_committed" } },
            statusCode: 201,
          };
        }
        return where?.key ? mockIdempotency[where.key] || null : null;
      });

      (vi.mocked(db.idempotencyKey.create) as any).mockImplementationOnce(async () => {
        const err: any = new Error("Unique constraint failed");
        err.code = "P2002";
        throw err;
      });

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        body: JSON.stringify({ idempotencyKey: pendingKey, items, payment }),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(201);
      expect(res.headers.get("X-Idempotent-Replay")).toBe("true");
      const data = await res.json();
      expect(data.order.id).toBe("ord_winner_committed");
    });

    it("returns controlled 503 without leaking Prisma error when P2002 winner response does not become visible", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier Bob", role: "CASHIER" },
      } as any);

      const timeoutKey = "p2002_stalled_winner";
      const { db } = await import("@/lib/db");
      const { computePosRequestHash } = await import("@/lib/pos/idempotency");

      const items = [{ productId: "prod_apple", quantity: 1 }];
      const payment = { method: "CASH", tendered: 12000 };
      const expectedHash = computePosRequestHash(items, payment);

      let findCount = 0;
      (vi.mocked(db.idempotencyKey.findUnique) as any).mockImplementation(async ({ where }: any) => {
        if (where?.key === timeoutKey) {
          findCount++;
          if (findCount === 1) return null; // pre-check
          // Continues to return response: null (simulating stalled winner)
          return {
            key: timeoutKey,
            requestHash: expectedHash,
            response: null,
            statusCode: 201,
          };
        }
        return where?.key ? mockIdempotency[where.key] || null : null;
      });

      (vi.mocked(db.idempotencyKey.create) as any).mockImplementationOnce(async () => {
        const err: any = new Error("Unique constraint failed");
        err.code = "P2002";
        throw err;
      });

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        body: JSON.stringify({ idempotencyKey: timeoutKey, items, payment }),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(503);
      expect(res.headers.get("Retry-After")).toBe("1");
      const data = await res.json();
      expect(data.error).toContain("A concurrent request with this Idempotency-Key is currently processing");
      // Never leak Prisma errors!
      expect(data.error).not.toContain("P2002");
      expect(data.error).not.toContain("Unique constraint");
    });

    it("sanitizes infrastructure failures in POS checkout to controlled 503 instead of raw errors", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier Bob", role: "CASHIER" },
      } as any);

      const { db } = await import("@/lib/db");
      vi.mocked(db.$transaction).mockImplementationOnce(async () => {
        const infraErr: any = new Error("Timed out fetching a connection from the pool");
        infraErr.code = "P2024";
        throw infraErr;
      });

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        body: JSON.stringify({
          idempotencyKey: "infra_timeout_key",
          items: [{ productId: "prod_apple", quantity: 1 }],
          payment: { method: "CASH", tendered: 12000 },
        }),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(503);
      const data = await res.json();
      expect(data.error).toBe("Database service temporarily busy. Please retry shortly.");
      expect(data.error).not.toContain("P2024");
    });
  });

  describe("GET /api/admin/pos/orders/[id]/receipt", () => {
    it("returns receipt data without mutating any database records (pure read-only)", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", role: "CASHIER" },
      } as any);

      mockOrders["ord_read_test"] = {
        id: "ord_read_test",
        orderNumber: "POS-20261001-0001",
        channel: "POS",
        customerName: "Alice",
        subtotal: 12000,
        total: 12000,
        items: [
          { name: "Shimla Apples", unit: "1 kg", quantity: 1, price: 12000, subtotal: 12000 },
        ],
        payments: [
          { id: "pay_1", amount: 12000, method: "CASH", recordedBy: { name: "Cashier" }, paidAt: new Date() },
        ],
        createdAt: new Date(),
      };

      const initialDbDump = JSON.stringify(mockOrders);

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders/ord_read_test/receipt");
      const res = await getReceiptHandler(req, {
        params: Promise.resolve({ id: "ord_read_test" }),
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.receipt.orderNumber).toBe("POS-20261001-0001");

      // Verify zero mutations
      expect(JSON.stringify(mockOrders)).toBe(initialDbDump);
    });
  });

  describe("Cancellation & Refund Invariants", () => {
    it("idempotently cancels order and refunds linked payment without double-restoring stock", async () => {
      // 1. Setup placed order
      mockOrders["ord_to_cancel"] = {
        id: "ord_to_cancel",
        orderNumber: "QC-20261001-0099",
        status: "PLACED",
        paymentStatus: "COLLECTED",
        userId: "user_owner",
        customerPhone: "9876543210",
        items: [{ productId: "prod_apple", qtyMilli: 2000, quantity: 2 }],
        tokensEarned: 0,
        tokensRedeemed: 0,
        couponCode: null,
      };
      mockPayments["pay_to_cancel"] = {
        id: "pay_to_cancel",
        orderId: "ord_to_cancel",
        status: "COLLECTED",
      };

      // Set initial stock = 3
      mockProducts["prod_apple"].stockMilli = 3000;

      vi.mocked(auth).mockResolvedValue({
        user: { id: "user_owner", role: "CUSTOMER" },
      } as any);

      // Cancel order
      const req = new NextRequest("http://localhost:3000/api/orders/ord_to_cancel/cancel", {
        method: "POST",
      });
      const res = await cancelCustomerOrderHandler(req, {
        params: Promise.resolve({ id: "ord_to_cancel" }),
      });

      expect(res.status).toBe(200);
      expect(mockOrders["ord_to_cancel"].status).toBe("CANCELLED");
      expect(mockOrders["ord_to_cancel"].paymentStatus).toBe("REFUNDED");
      expect(mockPayments["pay_to_cancel"].status).toBe("REFUNDED");
      // Stock restored: 3 + 2 = 5
      expect(mockProducts["prod_apple"].stockMilli).toBe(5000);

      // Calling cancel AGAIN on the already cancelled order should fail and NOT double-restore stock!
      const res2 = await cancelCustomerOrderHandler(req, {
        params: Promise.resolve({ id: "ord_to_cancel" }),
      });
      expect(res2.status).toBe(400);
      expect(mockProducts["prod_apple"].stockMilli).toBe(5000); // Remained 5, did not become 7!
    });

    it("rejects CASHIER from updating order status via admin status route", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", role: "CASHIER" },
      } as any);

      const req = new NextRequest("http://localhost:3000/api/admin/orders/ord_123/status", {
        method: "PATCH",
        body: JSON.stringify({ status: "CANCELLED" }),
      });

      const res = await updateOrderStatusHandler(req, {
        params: Promise.resolve({ id: "ord_123" }),
      });

      expect(res.status).toBe(403);
    });
  });

  describe("POS Abusive Payload & Boundary Hardening", () => {
    it("rejects idempotency key shorter than 8 characters", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier", role: "CASHIER" },
      } as any);

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        headers: { "Idempotency-Key": "short" },
        body: JSON.stringify({
          items: [{ productId: "prod_apple", quantity: 1 }],
          payment: { method: "CASH", tendered: 10000 },
        }),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("between 8 and 128 characters");
    });

    it("rejects idempotency key longer than 128 characters", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier", role: "CASHIER" },
      } as any);

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        headers: { "Idempotency-Key": "k".repeat(129) },
        body: JSON.stringify({
          items: [{ productId: "prod_apple", quantity: 1 }],
          payment: { method: "CASH", tendered: 10000 },
        }),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("between 8 and 128 characters");
    });

    it("rejects idempotency key with whitespace or invalid characters", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier", role: "CASHIER" },
      } as any);

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        headers: { "Idempotency-Key": "invalid key with spaces" },
        body: JSON.stringify({
          items: [{ productId: "prod_apple", quantity: 1 }],
          payment: { method: "CASH", tendered: 10000 },
        }),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("format invalid");
    });

    it("rejects cart payloads with more than 100 lines", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier", role: "CASHIER" },
      } as any);

      const items = Array.from({ length: 101 }, (_, i) => ({
        productId: `prod_sample_${i}`,
        quantity: 1,
      }));

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        headers: { "Idempotency-Key": "valid_key_101_lines" },
        body: JSON.stringify({
          items,
          payment: { method: "CASH", tendered: 10000 },
        }),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Order cannot exceed 100 cart lines");
    });

    it("rejects individual item quantity exceeding 10,000", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier", role: "CASHIER" },
      } as any);

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        headers: { "Idempotency-Key": "valid_key_huge_qty" },
        body: JSON.stringify({
          items: [{ productId: "prod_apple", quantity: 10001 }],
          payment: { method: "CASH", tendered: 100000000 },
        }),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("exceeds maximum allowed limit");
    });

    it("bounds customer name, phone, reference, and notes consistently before DB persistence", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "cashier_1", name: "Cashier", role: "CASHIER" },
      } as any);

      const key = `valid_bounded_${Date.now()}`;
      const longName = "A".repeat(150);
      const longPhone = "+91-9876543210-overflow-excessive";
      const longRef = "UPI-REF-" + "R".repeat(120);
      const longNotes = "N".repeat(300);

      const req = new NextRequest("http://localhost:3000/api/admin/pos/orders", {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({
          items: [{ productId: "prod_apple", quantity: 1 }],
          payment: {
            method: "UPI",
            reference: longRef,
          },
          customer: {
            name: longName,
            phone: longPhone,
          },
          notes: longNotes,
        }),
      });

      const res = await createPosOrderHandler(req);
      expect(res.status).toBe(201);
      const data = await res.json();

      // Check persisted order fields in mock DB
      const order = mockOrders[data.order.id];
      expect(order).toBeDefined();
      expect(order.customerName).toBe("A".repeat(100));
      expect(order.customerPhone.length).toBeLessThanOrEqual(20);
      expect(order.notes).toBe("N".repeat(200));

      const payment = mockPayments[data.payment.id];
      expect(payment).toBeDefined();
      expect(payment.reference).toBe(longRef.slice(0, 80));
      expect(payment.notes).toBe("N".repeat(200));
    });
  });
});

