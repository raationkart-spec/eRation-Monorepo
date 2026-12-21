import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

const resolveRequester = vi.fn();
vi.mock("@/lib/orders/access", () => ({ resolveRequester: (...a: unknown[]) => resolveRequester(...a) }));
const anonymizeUser = vi.fn(async (..._a: unknown[]) => {});
vi.mock("@/lib/accountDeletion", () => ({ anonymizeUser: (...a: unknown[]) => anonymizeUser(...a) }));

import { POST } from "@/app/api/user/delete/route";

describe("POST /api/user/delete as staff", () => {
  it("refuses to anonymise an ADMIN or any non-CUSTOMER account with 403", async () => {
    for (const role of ["ADMIN", "MANAGER", "CASHIER", "RIDER"]) {
      resolveRequester.mockResolvedValue({ id: "u1", role, isStaff: true });
      const res = await POST(
        new NextRequest("http://x/api/user/delete", {
          method: "POST",
          body: JSON.stringify({ confirm: "DELETE" }),
        }),
      );
      expect(res.status).toBe(403);
      expect(anonymizeUser).not.toHaveBeenCalled();
    }
  });
});
