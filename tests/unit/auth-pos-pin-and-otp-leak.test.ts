import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const check = vi.fn();
vi.mock("@/lib/authGuard", () => ({ assertAuthorizedRoles: (...a: any[]) => check(...a) }));
const verifyStaffPin = vi.fn();
vi.mock("@/lib/pos/pin", () => ({ verifyStaffPin: (...a: any[]) => verifyStaffPin(...a) }));

import { POST as pinVerify } from "@/app/api/admin/pos/pin/verify/route";

describe("POST /api/admin/pos/pin/verify", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    check.mockResolvedValue({ authorized: true, user: { id: "cash1", role: "CASHIER", permissions: [] } });
    verifyStaffPin.mockResolvedValue({ user: { id: "cash1", name: "C", role: "CASHIER" } });
  });

  it("a CASHIER must not be able to test another staff member's PIN through this endpoint", async () => {
    const res = await pinVerify(
      new NextRequest("http://x/api/admin/pos/pin/verify", {
        method: "POST",
        body: JSON.stringify({ userId: "mgr1", pin: "1234" }),
      }),
    );
    expect(res.status).toBe(403);
    expect(verifyStaffPin).not.toHaveBeenCalled();
  });

  it("allows verifying the caller's own PIN", async () => {
    const res = await pinVerify(
      new NextRequest("http://x/api/admin/pos/pin/verify", {
        method: "POST",
        body: JSON.stringify({ userId: "cash1", pin: "1234" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(verifyStaffPin).toHaveBeenCalledWith("cash1", "1234", { actorId: "cash1" });
  });
});
