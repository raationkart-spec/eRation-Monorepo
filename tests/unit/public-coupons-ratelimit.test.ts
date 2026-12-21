import { describe, expect, it, vi, beforeEach } from "vitest";

const findMany = vi.fn();
vi.mock("@/lib/db", () => ({ db: { coupon: { findMany: (...a: unknown[]) => findMany(...a) } } }));
let ip = "1.2.3.4";
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": ip }) }));

import { GET } from "@/app/api/coupons/route";
import { resetRateLimit } from "@/lib/rateLimit";
import { PUBLIC_CATALOG_LIMIT } from "@/lib/publicRateLimit";

describe("GET /api/coupons (public)", () => {
  beforeEach(() => { findMany.mockReset(); resetRateLimit(); ip = "1.2.3.4"; });

  it("queries only active public coupons and exposes no counters or ids", async () => {
    findMany.mockResolvedValue([
      { code: "A", description: "d", discountType: "FLAT", discountValue: 5000, minOrderValue: 10000, maxDiscount: null, expiresAt: null, usageLimit: 10, usedCount: 3 },
      { code: "FULL", description: null, discountType: "FLAT", discountValue: 100, minOrderValue: 0, maxDiscount: null, expiresAt: null, usageLimit: 5, usedCount: 5 },
    ]);
    const res = await GET();
    expect(findMany.mock.calls[0][0].where).toMatchObject({ isActive: true, isPublic: true });
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(body[0]).toEqual({ code: "A", description: "d", discountType: "FLAT", discountValue: 5000, minOrderValue: 10000, maxDiscount: null, expiresAt: null });
    expect(res.headers.get("cache-control")).toContain("s-maxage");
  });

  it("returns 429 (not cacheable) after PUBLIC_CATALOG_LIMIT requests per IP, other IPs unaffected", async () => {
    findMany.mockResolvedValue([]);
    for (let i = 0; i < PUBLIC_CATALOG_LIMIT; i++) expect((await GET()).status).toBe(200);
    const blocked = await GET();
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("cache-control")).toBe("no-store");
    ip = "5.6.7.8";
    expect((await GET()).status).toBe(200);
  });
});
