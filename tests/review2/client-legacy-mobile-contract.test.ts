import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import path from "node:path";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => ({ db: { order: { findMany: async () => [], findUnique: async () => null }, user: { findUnique: async () => null } } }));

const root = path.resolve(__dirname, "../..");

describe("installed mobile v1.0.x (git show main:Mobile-app/lib/api.ts) vs new server", () => {
  // v1.0.x getOrders/getOrder/getTokenBalance send NO Authorization header, only ?email=&phone=.
  // Server now ignores email/phone and requires a session/bearer, so old installs lose order history,
  // order tracking after checkout and coin balance. Expected-compatible behaviour asserted here.
  it.fails("GET /api/orders?email=... without auth still serves legacy clients (200)", async () => {
    const { GET } = await import("@/app/api/orders/route");
    const res = await GET(new NextRequest("http://x/api/orders?email=a@b.com&phone=9999999999"));
    expect(res.status).toBe(200);
  });
  it.fails("GET /api/user/tokens?email=... without auth still serves legacy clients (200)", async () => {
    const { GET } = await import("@/app/api/user/tokens/route");
    const res = await GET(new NextRequest("http://x/api/user/tokens?email=a@b.com"));
    expect(res.status).toBe(200);
  });
});
