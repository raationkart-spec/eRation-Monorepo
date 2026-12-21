import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST as createOrderHandler } from "@/app/api/orders/route";

vi.mock("@/lib/auth", () => ({
  auth: vi.fn(),
}));

let mockProducts: Record<string, any> = {};

vi.mock("@/lib/db", () => {
  const mockDb: any = {
    product: {
      findMany: vi.fn(async ({ where }) => {
        if (where?.id?.in) {
          return where.id.in.map((id: string) => mockProducts[id]).filter(Boolean);
        }
        return Object.values(mockProducts);
      }),
      findUnique: vi.fn(async ({ where }) => mockProducts[where.id] || null),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    user: {
      findUnique: vi.fn(async () => null),
      findFirst: vi.fn(async () => null),
      update: vi.fn(async () => ({})),
    },
    order: {
      create: vi.fn(async ({ data }) => ({
        id: "ord_cust_123",
        ...data,
        createdAt: new Date(),
      })),
    },
    orderSequence: {
      upsert: vi.fn(async () => ({ prefix: "QC", currentVal: 1 })),
    },
    coupon: {
      findUnique: vi.fn(async () => null),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    serviceablePincode: {
      findMany: vi.fn(async () => [{ pincode: "734001" }]),
    },
    storeConfig: {
      findUnique: vi.fn(async () => ({
        id: "default",
        deliveryFee: 2900,
        freeDeliveryThreshold: 29900,
        platformFee: 200,
      })),
    },
    $transaction: vi.fn(async (cb) => await cb(mockDb)),
  };
  return { db: mockDb };
});

import { auth } from "@/lib/auth";

describe("Customer Orders /api/orders Error Sanitization & Invariants", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockProducts = {
      prod_banana: {
        id: "prod_banana",
        name: "Robusta Banana",
        unit: "500 g",
        emoji: "🍌",
        price: 4000,
        mrp: 5000,
        stockQty: 20,
        isActive: true,
        categorySlug: "fruits",
      },
    };
  });

  it("returns 400 with user-safe message for missing items", async () => {
    vi.mocked(auth).mockResolvedValue(null as any);

    const req = new NextRequest("http://localhost:3000/api/orders", {
      method: "POST",
      body: JSON.stringify({
        items: [],
        address: { line1: "123 Hill Cart Road", pincode: "734001" },
        customerName: "Suman",
        customerPhone: "9876543210",
      }),
    });

    const res = await createOrderHandler(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("must contain at least one item");
  });

  it("returns 400 with user-safe message for missing delivery address or customer details", async () => {
    vi.mocked(auth).mockResolvedValue(null as any);

    const req = new NextRequest("http://localhost:3000/api/orders", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod_banana", quantity: 1 }],
        address: null,
        customerName: "Suman",
        customerPhone: "9876543210",
      }),
    });

    const res = await createOrderHandler(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("Address and customer details are required");
  });

  it("returns sanitized 503 Service Unavailable for database infrastructure timeouts (not raw 400)", async () => {
    vi.mocked(auth).mockResolvedValue(null as any);

    const { db } = await import("@/lib/db");
    // Simulate database connection pool exhaustion
    vi.mocked(db.$transaction).mockImplementationOnce(async () => {
      const poolErr: any = new Error("Timed out fetching a connection from the pool");
      poolErr.code = "P2024";
      throw poolErr;
    });

    const req = new NextRequest("http://localhost:3000/api/orders", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod_banana", quantity: 1 }],
        address: { line1: "123 Hill Cart Road", pincode: "734001" },
        customerName: "Suman",
        customerPhone: "9876543210",
      }),
    });

    const res = await createOrderHandler(req);
    // Must NOT be 400 Bad Request
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toBe("Database service temporarily busy. Please retry shortly.");
    expect(data.error).not.toContain("P2024");
    expect(data.error).not.toContain("pool");
  });

  it("returns sanitized 500 for unexpected internal errors (not raw 400)", async () => {
    vi.mocked(auth).mockResolvedValue(null as any);

    const { db } = await import("@/lib/db");
    vi.mocked(db.$transaction).mockImplementationOnce(async () => {
      throw new Error("Disk corruption or unhandled internal failure at runtime");
    });

    const req = new NextRequest("http://localhost:3000/api/orders", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod_banana", quantity: 1 }],
        address: { line1: "123 Hill Cart Road", city: "Siliguri", state: "West Bengal", pincode: "734001" },
        customerName: "Suman",
        customerPhone: "9876543210",
      }),
    });

    const res = await createOrderHandler(req);
    // Must NOT be 400 Bad Request
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.error).toBe("Failed to create order");
    // Ensure internal error details are not leaked
    expect(data.error).not.toContain("Disk corruption");
  });

  it("rejects orders with more than 100 cart lines with 400", async () => {
    vi.mocked(auth).mockResolvedValue(null as any);

    const items = Array.from({ length: 101 }, (_, i) => ({
      productId: `prod_${i}`,
      quantity: 1,
    }));

    const req = new NextRequest("http://localhost:3000/api/orders", {
      method: "POST",
      body: JSON.stringify({
        items,
        address: { line1: "123 Hill Cart Road", pincode: "734001" },
        customerName: "Suman",
        customerPhone: "9876543210",
      }),
    });

    const res = await createOrderHandler(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("Order cannot exceed 100 cart lines");
  });

  it("rejects orders with individual quantity exceeding 10,000 with 400", async () => {
    vi.mocked(auth).mockResolvedValue(null as any);

    const req = new NextRequest("http://localhost:3000/api/orders", {
      method: "POST",
      body: JSON.stringify({
        items: [{ productId: "prod_banana", quantity: 10001 }],
        address: { line1: "123 Hill Cart Road", pincode: "734001" },
        customerName: "Suman",
        customerPhone: "9876543210",
      }),
    });

    const res = await createOrderHandler(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("exceeds maximum allowed limit");
  });
});
