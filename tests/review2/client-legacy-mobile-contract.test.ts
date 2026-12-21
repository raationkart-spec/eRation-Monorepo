import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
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

describe("web checkout failure handling", () => {
  // /app/checkout/page.tsx: any non-ok, non-409 response (store closed 503, min-order 400,
  // 429, 500) and any network error falls through to addOrder(order)+clearCart()+router.replace(placed=true):
  // the customer sees "Order placed" for an order that does not exist server-side.
  it.fails("non-ok /api/orders response must not create a local 'placed' order", () => {
    const src = readFileSync(path.join(root, "app/checkout/page.tsx"), "utf8");
    const elseBranch = src.slice(src.indexOf("const errData = await res.json()"));
    const afterConflict = elseBranch.slice(elseBranch.indexOf("return;\n          }") + 1);
    const until = afterConflict.slice(0, afterConflict.indexOf(".catch"));
    expect(until).not.toMatch(/addOrder\(order\)/);
  });
});
