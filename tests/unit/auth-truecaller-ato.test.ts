import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const admin = {
  id: "adm1",
  email: "owner@store.in",
  phone: null,
  name: "Owner",
  role: "ADMIN",
  isActive: true,
  tokenBalance: 0,
  image: null,
  emailVerified: new Date(),
};

const createdCustomer = {
  id: "cust1",
  email: null,
  phone: "+919876543210",
  name: "User 3210",
  role: "CUSTOMER",
  isActive: true,
  tokenBalance: 0,
  image: null,
};

let phoneLookupResult: any = null;
const findUnique = vi.fn(async ({ where }: any) => {
  if (where.email === admin.email) return admin;
  if (where.phone === "+919876543210") return phoneLookupResult;
  return null;
});
const update = vi.fn(async ({ data }: any) => ({ ...createdCustomer, ...data }));
const create = vi.fn(async ({ data }: any) => ({ ...createdCustomer, ...data }));

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findUnique: (a: any) => findUnique(a),
      update: (a: any) => update(a),
      create: (a: any) => create(a),
      delete: vi.fn(),
    },
    order: { updateMany: vi.fn() },
    address: { updateMany: vi.fn() },
    account: { upsert: vi.fn(async () => ({})), deleteMany: vi.fn() },
  },
}));

import { POST } from "@/app/api/auth/truecaller/route";
import { resetRateLimit } from "@/lib/rateLimit";

describe("truecaller login", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    phoneLookupResult = null;
    resetRateLimit();
    process.env.NEXTAUTH_SECRET = "local-test-secret-1234567890";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).endsWith("/token")) {
          return new Response(JSON.stringify({ access_token: "x" }), { status: 200 });
        }
        return new Response(JSON.stringify({ phone_number: "9876543210", email: "owner@store.in" }), { status: 200 });
      }),
    );
  });

  it("does not hand out a token for an existing (admin) account based on an unverified Truecaller e-mail", async () => {
    const res = await POST(
      new NextRequest("http://x/api/auth/truecaller", {
        method: "POST",
        body: JSON.stringify({ authorizationCode: "c", codeVerifier: "v" }),
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user?.id).toBe("cust1");
    expect(body.user?.id).not.toBe("adm1");
    expect(body.user?.role).toBe("CUSTOMER");
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ phone: "+919876543210", role: "CUSTOMER" }),
      }),
    );
  });

  it("rejects staff accounts even if their phone matches Truecaller", async () => {
    phoneLookupResult = { ...admin, phone: "+919876543210" };
    const res = await POST(
      new NextRequest("http://x/api/auth/truecaller", {
        method: "POST",
        body: JSON.stringify({ authorizationCode: "c", codeVerifier: "v" }),
      }),
    );
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.token).toBeUndefined();
  });
});
