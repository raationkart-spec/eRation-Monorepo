/**
 * REVIEW2 / AUTHN: /api/auth/truecaller links the *Truecaller-supplied, unverified* e-mail to an
 * existing account (including staff) and mints a bearer token for that account.
 * Desired behaviour (it.fails until fixed): never match/merge an existing user on an e-mail that
 * the identity provider has not verified as belonging to the caller.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const admin = { id: "adm1", email: "owner@store.in", phone: null, name: "Owner", role: "ADMIN", isActive: true,
  tokenBalance: 0, image: null, emailVerified: new Date() };
const findUnique = vi.fn(async ({ where }: any) => (where.email === admin.email ? admin : null));
const update = vi.fn(async ({ data }: any) => ({ ...admin, ...data }));
vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: (a: any) => findUnique(a), update: (a: any) => update(a), create: vi.fn(), delete: vi.fn() },
    order: { updateMany: vi.fn() }, address: { updateMany: vi.fn() },
    account: { upsert: vi.fn(async () => ({})), deleteMany: vi.fn() },
  },
}));

import { POST } from "@/app/api/auth/truecaller/route";
import { resetRateLimit } from "@/lib/rateLimit";

describe("truecaller login", () => {
  beforeEach(() => {
    resetRateLimit();
    process.env.NEXTAUTH_SECRET = "local-test-secret-1234567890";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).endsWith("/token")) return new Response(JSON.stringify({ access_token: "x" }), { status: 200 });
      // attacker's own Truecaller profile: their phone, but victim/admin's e-mail typed into the profile
      return new Response(JSON.stringify({ phone_number: "9876543210", email: "owner@store.in" }), { status: 200 });
    }));
  });

  it.fails("does not hand out a token for an existing (admin) account based on an unverified Truecaller e-mail", async () => {
    const res = await POST(new NextRequest("http://x/api/auth/truecaller", {
      method: "POST", body: JSON.stringify({ authorizationCode: "c", codeVerifier: "v" }),
    }));
    const body = await res.json();
    // BUG: 200 + token whose sub is the ADMIN user id
    expect(body.user?.id).not.toBe("adm1");
  });
});
