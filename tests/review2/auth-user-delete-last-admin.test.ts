import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

const resolveRequester = vi.fn();
vi.mock("@/lib/orders/access", () => ({ resolveRequester: (...a: unknown[]) => resolveRequester(...a) }));
const anonymizeUser = vi.fn(async () => {});
vi.mock("@/lib/accountDeletion", () => ({ anonymizeUser: (...a: unknown[]) => anonymizeUser(...a) }));

import { POST } from "@/app/api/user/delete/route";

// /api/user/delete is meant for customers; staff accounts (esp. the last active ADMIN) can self-anonymise,
// which sets isActive=false, nulls email/passwordHash (staff PATCH/DELETE guards "last admin" are bypassed).
describe("POST /api/user/delete as staff", () => {
  it.fails("refuses to anonymise an ADMIN account (last-admin lockout guard bypass)", async () => {
    resolveRequester.mockResolvedValue({ id: "adm1", role: "ADMIN", isStaff: true });
    const res = await POST(new NextRequest("http://x/api/user/delete", { method: "POST", body: JSON.stringify({ confirm: "DELETE" }) }));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(anonymizeUser).not.toHaveBeenCalled();
  });
});
