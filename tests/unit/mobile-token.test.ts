import { describe, it, expect } from "vitest";
import { signMobileToken, verifyMobileToken } from "@/lib/auth/mobileToken";

describe("Mobile Bearer JWT Sign & Verify", () => {
  it("signs and verifies a valid Bearer token", () => {
    const token = signMobileToken({
      id: "user_123",
      email: "customer@example.com",
      phone: "+919876543210",
      role: "CUSTOMER",
    });

    const verified = verifyMobileToken(`Bearer ${token}`);
    expect(verified).not.toBeNull();
    expect(verified?.sub).toBe("user_123");
    expect(verified?.email).toBe("customer@example.com");
    expect(verified?.phone).toBe("+919876543210");
    expect(verified?.role).toBe("CUSTOMER");
  });

  it("rejects tampered tokens", () => {
    const token = signMobileToken({ id: "user_123", role: "CUSTOMER" });
    const [h, p, s] = token.split(".");
    const tampered = `${h}.${p}.${s.slice(0, -2)}AA`;
    expect(verifyMobileToken(`Bearer ${tampered}`)).toBeNull();
  });

  it("rejects expired tokens", () => {
    const token = signMobileToken({ id: "user_123", role: "CUSTOMER" }, -10);
    expect(verifyMobileToken(`Bearer ${token}`)).toBeNull();
  });

  it("rejects missing or malformed tokens", () => {
    expect(verifyMobileToken(null)).toBeNull();
    expect(verifyMobileToken("")).toBeNull();
    expect(verifyMobileToken("Bearer invalid.token")).toBeNull();
  });
});
