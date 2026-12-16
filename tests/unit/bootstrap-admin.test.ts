import { describe, it, expect } from "vitest";
import {
  getBootstrapAdminCredentials,
  isStrongAdminPassword,
} from "@/lib/auth/bootstrap";

describe("Production Bootstrap Admin Credentials Hardening", () => {
  describe("isStrongAdminPassword", () => {
    it("rejects weak/default passwords", () => {
      expect(isStrongAdminPassword("admin123")).toBe(false);
      expect(isStrongAdminPassword("admin")).toBe(false);
      expect(isStrongAdminPassword("password")).toBe(false);
      expect(isStrongAdminPassword("12345678")).toBe(false);
      expect(isStrongAdminPassword("quickcart123")).toBe(false);
      expect(isStrongAdminPassword("administrator")).toBe(false);
    });

    it("rejects passwords shorter than 8 characters", () => {
      expect(isStrongAdminPassword("abc")).toBe(false);
      expect(isStrongAdminPassword("1234567")).toBe(false);
      expect(isStrongAdminPassword("")).toBe(false);
    });

    it("accepts strong passwords of sufficient length", () => {
      expect(isStrongAdminPassword("Str0ngP@ssw0rd!2026")).toBe(true);
      expect(isStrongAdminPassword("quickcart-super-secret-admin-key-99")).toBe(true);
      expect(isStrongAdminPassword("xK#9mP$2vL@qW4zR")).toBe(true);
    });
  });

  describe("getBootstrapAdminCredentials in PRODUCTION (NODE_ENV=production)", () => {
    const prodEnv: NodeJS.ProcessEnv = {
      NODE_ENV: "production",
    };

    it("strictly disables bootstrap admin when environment variables are omitted", () => {
      const creds = getBootstrapAdminCredentials({ ...prodEnv });
      expect(creds).toBeNull();
    });

    it("strictly disables bootstrap admin when fallback default admin123 is provided", () => {
      const creds = getBootstrapAdminCredentials({
        ...prodEnv,
        ADMIN_EMAIL: "admin@quickcart.com",
        ADMIN_PASSWORD: "admin123", // default weak password
      });
      expect(creds).toBeNull();
    });

    it("strictly disables bootstrap admin when weak password is provided", () => {
      const creds = getBootstrapAdminCredentials({
        ...prodEnv,
        ADMIN_EMAIL: "ops@quickcart.com",
        ADMIN_PASSWORD: "short", // < 8 chars
      });
      expect(creds).toBeNull();
    });

    it("strictly disables bootstrap admin when ADMIN_EMAIL is missing", () => {
      const creds = getBootstrapAdminCredentials({
        ...prodEnv,
        ADMIN_PASSWORD: "Str0ngP@ssw0rd!2026",
      });
      expect(creds).toBeNull();
    });

    it("strictly disables bootstrap admin when ADMIN_PASSWORD is missing", () => {
      const creds = getBootstrapAdminCredentials({
        ...prodEnv,
        ADMIN_EMAIL: "ops@quickcart.com",
      });
      expect(creds).toBeNull();
    });

    it("enables bootstrap admin only when both email and a strong password are explicitly configured", () => {
      const creds = getBootstrapAdminCredentials({
        ...prodEnv,
        ADMIN_EMAIL: "SecuredAdmin@QuickCart.com",
        ADMIN_PASSWORD: "Super-Secure-Production-Key-2026!",
      });
      expect(creds).not.toBeNull();
      expect(creds?.email).toBe("securedadmin@quickcart.com");
      expect(creds?.password).toBe("Super-Secure-Production-Key-2026!");
    });
  });

  describe("getBootstrapAdminCredentials in DEVELOPMENT / TEST (NODE_ENV !== production)", () => {
    it("falls back to development defaults when env vars are unset", () => {
      const creds = getBootstrapAdminCredentials({
        NODE_ENV: "development",
      });
      expect(creds).not.toBeNull();
      expect(creds?.email).toBe("admin@quickcart.com");
      expect(creds?.password).toBe("admin123");
    });

    it("allows custom credentials in development", () => {
      const creds = getBootstrapAdminCredentials({
        NODE_ENV: "development",
        ADMIN_EMAIL: "devadmin@quickcart.local",
        ADMIN_PASSWORD: "devpassword",
      });
      expect(creds).not.toBeNull();
      expect(creds?.email).toBe("devadmin@quickcart.local");
      expect(creds?.password).toBe("devpassword");
    });
  });
});
