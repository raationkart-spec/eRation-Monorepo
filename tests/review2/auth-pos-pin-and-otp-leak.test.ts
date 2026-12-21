import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const check = vi.fn();
vi.mock("@/lib/authGuard", () => ({ assertAuthorizedRoles: (...a: any[]) => check(...a) }));
const verifyStaffPin = vi.fn();
vi.mock("@/lib/pos/pin", () => ({ verifyStaffPin: (...a: any[]) => verifyStaffPin(...a) }));

import { POST as pinVerify } from "@/app/api/admin/pos/pin/verify/route";

describe("POST /api/admin/pos/pin/verify", () => {
  beforeEach(() => {
    check.mockResolvedValue({ authorized: true, user: { id: "cash1", role: "CASHIER", permissions: [] } });
    verifyStaffPin.mockResolvedValue({ user: { id: "mgr1", name: "M", role: "MANAGER" } });
  });
  // Any cashier can submit PIN guesses for ANY staff id (manager/admin) -> offline brute force of a
  // 4-digit manager PIN at 5 guesses / 15 min (and permanent lock-out DoS of the manager's PIN).
  it.fails("a CASHIER must not be able to test another staff member's PIN through this endpoint", async () => {
    const res = await pinVerify(new NextRequest("http://x/api/admin/pos/pin/verify", {
      method: "POST", body: JSON.stringify({ userId: "mgr1", pin: "1234" }),
    }));
    expect(res.status).toBe(403);
  });
});
