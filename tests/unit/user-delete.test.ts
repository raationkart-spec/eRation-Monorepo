import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const resolveRequester = vi.fn();
vi.mock("@/lib/orders/access", () => ({ resolveRequester: (...a: unknown[]) => resolveRequester(...a) }));

const tx = {
  order: { updateMany: vi.fn() },
  address: { deleteMany: vi.fn() },
  session: { deleteMany: vi.fn() },
  account: { deleteMany: vi.fn() },
  user: { update: vi.fn() },
};
vi.mock("@/lib/db", () => ({
  db: { $transaction: (fn: (t: typeof tx) => Promise<void>) => fn(tx) },
}));

import { POST } from "@/app/api/user/delete/route";
import { resetRateLimit } from "@/lib/rateLimit";

function req(body: unknown) {
  return new NextRequest("http://localhost/api/user/delete", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/user/delete", () => {
  beforeEach(() => {
    resetRateLimit();
    resolveRequester.mockReset();
    Object.values(tx).forEach((m) => Object.values(m).forEach((f) => f.mockReset()));
  });

  it("401 when unauthenticated", async () => {
    resolveRequester.mockResolvedValue(null);
    const res = await POST(req({ confirm: "DELETE" }));
    expect(res.status).toBe(401);
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it("400 without confirm", async () => {
    resolveRequester.mockResolvedValue({ id: "u1", role: "CUSTOMER", isStaff: false });
    for (const body of [{}, { confirm: "delete" }, "not json"]) {
      const res = await POST(req(body));
      expect(res.status).toBe(400);
    }
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it("anonymizes user, masks orders and removes personal data", async () => {
    resolveRequester.mockResolvedValue({ id: "u1", role: "CUSTOMER", isStaff: false });
    const res = await POST(req({ confirm: "DELETE" }));
    expect(res.status).toBe(200);
    expect(tx.order.updateMany).toHaveBeenCalledWith({
      where: { userId: "u1" },
      data: { customerName: "Deleted user", customerPhone: "XXXXXXXXXX" },
    });
    expect(tx.address.deleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } });
    expect(tx.session.deleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } });
    expect(tx.account.deleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: expect.objectContaining({
        name: "Deleted user",
        email: null,
        phone: null,
        image: null,
        isActive: false,
      }),
    });
  });

  it("429 after repeated attempts", async () => {
    resolveRequester.mockResolvedValue({ id: "u2", role: "CUSTOMER", isStaff: false });
    for (let i = 0; i < 3; i++) await POST(req({}));
    const res = await POST(req({ confirm: "DELETE" }));
    expect(res.status).toBe(429);
  });
});
