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

import { offlineGrant, authenticateOfflineCashier } from "@/lib/pos/offlineAuth";

describe("offline cashier grant", () => {
  beforeEach(() => { process.env.NEXTAUTH_SECRET = "local-test-secret-1234567890"; });

  it("grant is accepted 6 days after issue with no shift-state check (documents behaviour)", async () => {
    const id = { terminalId: "t1", shiftId: "s1", cashierId: "c1" };
    const grant = offlineGrant(id, TOKEN, Date.now() + 6 * 86400_000);
    const actor = await authenticateOfflineCashier({} as NextRequest, { ...id, offlineGrant: grant });
    expect(actor.id).toBe("c1");
  });

  // Desired: grant stops working once the shift it was minted for is closed (Z-report already printed);
  // saleService then calls lockOpenShift(..., allowClosed = isOfflineSale) so sales can still be injected.
  it.fails("authenticateOfflineCashier consults the shift (open/closed) before accepting the grant", async () => {
    const id = { terminalId: "t1", shiftId: "s1", cashierId: "c1" };
    const grant = offlineGrant(id, TOKEN);
    await authenticateOfflineCashier({} as NextRequest, { ...id, offlineGrant: grant });
    expect(shiftLookups).toHaveBeenCalled();
  });
});
