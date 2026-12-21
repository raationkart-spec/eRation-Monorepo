import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { OrderStatus } from "@prisma/client";
import { canTransitionOrder, isOrderStatus } from "@/lib/orders/stateMachine";
import { PATCH } from "@/app/api/admin/orders/[id]/status/route";

const { transaction, restore } = vi.hoisted(() => ({
  transaction: vi.fn(),
  restore: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: { $transaction: transaction } }));
vi.mock("@/lib/authGuard", () => ({
  assertAuthorizedRoles: vi.fn().mockResolvedValue({
    authorized: true,
    user: { id: "manager-1", role: "MANAGER" },
  }),
}));
vi.mock("@/lib/inventory/concurrency", () => ({ restoreInventoryAtomic: restore }));

function changeOrderStatus(status: string) {
  return PATCH(new NextRequest("http://localhost/api/admin/orders/order-1/status", {
    method: "PATCH",
    body: JSON.stringify({ status }),
  }), { params: Promise.resolve({ id: "order-1" }) });
}

describe("order state machine", () => {
  const fulfillment = ["PLACED", "CONFIRMED", "PACKED", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
  const statuses = [...fulfillment, "CANCELLED"] as const;

  it("allows only sequential fulfillment and cancellation of unfulfilled orders", () => {
    for (const [index, from] of statuses.entries()) {
      for (const to of statuses) {
        const expected = index < 4 && (to === fulfillment[index + 1] || to === "CANCELLED");
        expect(canTransitionOrder(from, to), `${from} → ${to}`).toBe(expected);
      }
    }
    expect(isOrderStatus("toString")).toBe(false);
  });
});

describe("admin order status route", () => {
  beforeEach(() => vi.clearAllMocks());

  it("allows exactly one of two cancels reading the same original status to restore stock and tokens", async () => {
    let status: OrderStatus = "PLACED";
    let readers = 0;
    let releaseReads!: () => void;
    const bothReading = new Promise<void>((resolve) => { releaseReads = resolve; });
    const tx = {
      order: {
        findUnique: vi.fn(async () => {
          const snapshot = {
            id: "order-1",
            orderNumber: "QC-1",
            status,
            items: [{ productId: "product-1", quantity: 2, qtyMilli: 2000 }],
            paymentStatus: "PENDING",
            userId: "customer-1",
            tokensRedeemed: 5,
            tokensEarned: 0,
          };
          if (++readers === 2) releaseReads();
          await bothReading;
          return snapshot;
        }),
        updateMany: vi.fn(async ({ where, data }) => {
          if (status !== where.status) return { count: 0 };
          status = data.status;
          return { count: 1 };
        }),
        update: vi.fn().mockResolvedValue({ id: "order-1", status: "CANCELLED" }),
      },
      payment: { updateMany: vi.fn() },
      user: { update: vi.fn() },
    };
    transaction.mockImplementation((run) => run(tx));

    const responses = await Promise.all([changeOrderStatus("CANCELLED"), changeOrderStatus("CANCELLED")]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(tx.order.updateMany).toHaveBeenCalledTimes(2);
    expect(restore).toHaveBeenCalledExactlyOnceWith(tx, [
      { productId: "product-1", qtyMilli: 2000 },
    ], expect.objectContaining({ actorId: "manager-1" }));
    expect(tx.user.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: "customer-1" },
      data: { tokenBalance: { increment: 5 } },
    });
    expect(tx.order.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        statusHistory: { create: expect.objectContaining({ actorId: "manager-1", status: "CANCELLED" }) },
      }),
    }));
  });

  it("records payment when a COD order is delivered", async () => {
    const tx = {
      order: {
        findUnique: vi.fn().mockResolvedValue({
          status: "OUT_FOR_DELIVERY", paymentMethod: "COD", total: 2_450, orderNumber: "QC-1",
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockResolvedValue({ status: "DELIVERED" }),
      },
      deliveryAssignment: { findUnique: vi.fn().mockResolvedValue(null) },
      shift: { findFirst: vi.fn().mockResolvedValue(null) },
      cashbookEntry: { create: vi.fn().mockResolvedValue({ id: "cb-1" }) },
      payment: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
    };
    transaction.mockImplementation((run) => run(tx));

    expect((await changeOrderStatus("DELIVERED")).status).toBe(200);
    expect(tx.payment.create).toHaveBeenCalledExactlyOnceWith({
      data: expect.objectContaining({
        orderId: "order-1",
        method: "COD",
        status: "COLLECTED",
        amount: 2_450,
        recordedById: "manager-1",
      }),
    });
  });
});
