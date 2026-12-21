import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

const row = {
  id: "u1",
  name: "Manager",
  email: "mgr@store.in",
  role: "MANAGER",
  emailVerified: new Date(),
  isActive: true,
  passwordHash: "scrypt:salt:hash",
  posPinHash: "scrypt:s:h",
  permissions: ["pos.void"],
  tokenBalance: 0,
  phone: null,
  image: null,
};
vi.mock("@/lib/db", () => ({
  db: { user: { findUnique: vi.fn(async () => row), update: vi.fn(), create: vi.fn() } },
}));
vi.mock("@/lib/auth/otp", () => ({ verifyEmailOtp: vi.fn(async () => true) }));

import { POST as verifyOtp } from "@/app/api/auth/verify-otp/route";
import { POST as verifyAlias } from "@/app/api/auth/verify/route";
import { resetRateLimit } from "@/lib/rateLimit";

const call = (h: any) =>
  h(new NextRequest("http://x", { method: "POST", body: JSON.stringify({ email: "mgr@store.in", otp: "123456" }) }));

describe("OTP verify responses must not serialise the raw User row", () => {
  it("verify-otp omits passwordHash/posPinHash", async () => {
    resetRateLimit();
    process.env.NEXTAUTH_SECRET = "local-test-secret-1234567890";
    const body = await (await call(verifyOtp)).json();
    expect(body.user).toEqual({
      id: "u1",
      name: "Manager",
      email: "mgr@store.in",
      phone: null,
      image: null,
      role: "MANAGER",
    });
    expect(body.user.passwordHash).toBeUndefined();
    expect(body.user.posPinHash).toBeUndefined();
  });

  it("legacy /api/auth/verify omits passwordHash/posPinHash", async () => {
    resetRateLimit();
    const body = await (await call(verifyAlias)).json();
    expect(body.user).toEqual({
      id: "u1",
      name: "Manager",
      email: "mgr@store.in",
      phone: null,
      image: null,
      role: "MANAGER",
    });
    expect(body.user.passwordHash).toBeUndefined();
    expect(body.user.posPinHash).toBeUndefined();
  });
});
