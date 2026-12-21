import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const shiftLookups = vi.fn();
vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: vi.fn(async () => ({ id: "c1", name: "C", role: "CASHIER", permissions: [] })) },
    shift: { findUnique: (...a: any[]) => shiftLookups(...a), findFirst: (...a: any[]) => shiftLookups(...a) },
  },
}));
vi.mock("@/lib/authGuard", () => ({ assertAuthorizedRoles: vi.fn() }));
const TOKEN = "A".repeat(43);
vi.mock("@/lib/pos/terminals", () => ({
  authenticateTerminal: vi.fn(async () => ({ id: "t1" })),
  extractTerminalToken: () => TOKEN,
}));

import {
  DEFAULT_OFFLINE_GRANT_TTL_MS,
  offlineGrant,
  authenticateOfflineCashier,
} from "@/lib/pos/offlineAuth";

describe("offline cashier grant", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXTAUTH_SECRET = "local-test-secret-1234567890";
  });

  it("defaults offline grant TTL to 24 hours", () => {
    expect(DEFAULT_OFFLINE_GRANT_TTL_MS).toBe(24 * 60 * 60 * 1000);
  });

  it("authenticateOfflineCashier consults the shift and accepts an open shift", async () => {
    const now = Date.now();
    shiftLookups.mockResolvedValue({
      id: "s1",
      terminalId: "t1",
      cashierId: "c1",
      status: "OPEN",
      openedAt: new Date(now - 3600_000),
      closedAt: null,
    });
    const id = { terminalId: "t1", shiftId: "s1", cashierId: "c1" };
    const grant = offlineGrant(id, TOKEN);
    const actor = await authenticateOfflineCashier({} as NextRequest, { ...id, offlineGrant: grant });
    expect(shiftLookups).toHaveBeenCalled();
    expect(actor.id).toBe("c1");
  });

  it("rejects offline grant for a closed shift without a valid in-window createdAtClient", async () => {
    const now = Date.now();
    shiftLookups.mockResolvedValue({
      id: "s1",
      terminalId: "t1",
      cashierId: "c1",
      status: "CLOSED",
      openedAt: new Date(now - 7200_000),
      closedAt: new Date(now - 3600_000),
    });
    const id = { terminalId: "t1", shiftId: "s1", cashierId: "c1" };
    const grant = offlineGrant(id, TOKEN);

    await expect(
      authenticateOfflineCashier({} as NextRequest, { ...id, offlineGrant: grant }),
    ).rejects.toThrow(/closed shift/i);

    // Out-of-window client timestamp (> closedAt + 5 min) is rejected
    await expect(
      authenticateOfflineCashier({} as NextRequest, {
        ...id,
        offlineGrant: grant,
        createdAtClient: new Date(now - 3000_000).toISOString(),
      }),
    ).rejects.toThrow(/window/i);

    // In-window client timestamp (within [openedAt, closedAt + 5 min]) is accepted
    const actor = await authenticateOfflineCashier({} as NextRequest, {
      ...id,
      offlineGrant: grant,
      createdAtClient: new Date(now - 5000_000).toISOString(),
    });
    expect(actor.id).toBe("c1");
  });
});
