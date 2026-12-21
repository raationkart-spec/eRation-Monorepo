import { describe, it, expect, vi, beforeEach } from "vitest";
import { randomBytes, scryptSync } from "node:crypto";

let mgrUser: any;

vi.mock("@/lib/authGuard", () => ({ assertAuthorizedRoles: vi.fn() }));
vi.mock("@/lib/pos/operations", () => ({
  PosError: class PosError extends Error {
    constructor(public status: number, message: string) {
      super(message);
    }
  },
  audit: vi.fn(),
  posTransaction: async (fn: any) =>
    fn({
      $queryRaw: vi.fn(async () => [mgrUser]),
      user: { update: vi.fn(async () => mgrUser) },
    }),
}));

import { verifyStaffPin, resetPinAttempts } from "@/lib/pos/pin";
import { resetRateLimit } from "@/lib/rateLimit";

describe("verifyStaffPin per-(actor, target) lockout and exponential backoff", () => {
  beforeEach(() => {
    const salt = randomBytes(16).toString("hex");
    const mgrHash = `scrypt:${salt}:${scryptSync("1234", salt, 64).toString("hex")}`;
    mgrUser = {
      id: "mgr1",
      role: "MANAGER",
      name: "Manager",
      isActive: true,
      posPinHash: mgrHash,
      posPinFailures: 0,
      posPinLockedUntil: null,
    };
    resetPinAttempts();
    resetRateLimit();
  });

  it("locks only the (actor, target) pair after 5 failed attempts and does not lock the manager", async () => {
    for (let i = 0; i < 4; i++) {
      await expect(
        verifyStaffPin("mgr1", "0000", { managerOnly: true, actorId: "cash1" }),
      ).rejects.toMatchObject({ status: 403 });
    }
    // 5th failure triggers 423 lockout for (cash1, mgr1)
    await expect(
      verifyStaffPin("mgr1", "0000", { managerOnly: true, actorId: "cash1" }),
    ).rejects.toMatchObject({ status: 423 });

    // Manager's own verification still succeeds
    const selfRes = await verifyStaffPin("mgr1", "1234", { actorId: "mgr1" });
    expect(selfRes.user.id).toBe("mgr1");

    // Another cashier can still get manager approval
    const otherRes = await verifyStaffPin("mgr1", "1234", { managerOnly: true, actorId: "cash2" });
    expect(otherRes.user.id).toBe("mgr1");
  });
});
