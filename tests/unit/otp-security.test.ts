import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

interface MockOtpRecord {
  id: string;
  email: string;
  otp: string;
  attempts: number;
  expiresAt: Date;
  createdAt: Date;
}

let mockOtpStore: MockOtpRecord[] = [];

vi.mock("@/lib/db", () => ({
  db: {
    emailOtp: {
      deleteMany: vi.fn(async ({ where }: { where: { email?: string; id?: string; attempts?: { lt: number }; expiresAt?: { gt: Date } } }) => {
        const before = mockOtpStore.length;
        mockOtpStore = mockOtpStore.filter((row) => {
          if (where.email && row.email !== where.email) return true;
          if (where.id && row.id !== where.id) return true;
          if (where.attempts?.lt !== undefined && !(row.attempts < where.attempts.lt)) return true;
          if (where.expiresAt?.gt !== undefined && !(row.expiresAt > where.expiresAt.gt)) return true;
          return false;
        });
        return { count: before - mockOtpStore.length };
      }),
      create: vi.fn(async ({ data }: { data: { email: string; otp: string; attempts: number; expiresAt: Date } }) => {
        const record: MockOtpRecord = {
          id: `otp_${mockOtpStore.length + 1}`,
          email: data.email,
          otp: data.otp,
          attempts: data.attempts,
          expiresAt: data.expiresAt,
          createdAt: new Date(),
        };
        mockOtpStore.push(record);
        return record;
      }),
      findFirst: vi.fn(async ({ where }: { where: { email: string } }) => {
        const matches = mockOtpStore.filter((r) => r.email === where.email);
        return matches.length > 0 ? matches[matches.length - 1] : null;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: { attempts: { increment: number } } }) => {
        const row = mockOtpStore.find((r) => r.id === where.id);
        if (!row) throw new Error("Not found");
        row.attempts += data.attempts.increment;
        return row;
      }),
    },
  },
}));

import {
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MS,
  generateOtp,
  getReviewAccountConfig,
  hashOtp,
  issueEmailOtp,
  verifyEmailOtp,
  verifyOtpHash,
} from "@/lib/auth/otp";

describe("OTP Security (P0-2)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    mockOtpStore = [];
    vi.clearAllMocks();
    delete process.env.REVIEW_ACCOUNT_ENABLED;
    delete process.env.REVIEW_ACCOUNT_EMAIL;
    delete process.env.REVIEW_ACCOUNT_OTP;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("generates 6-digit numeric OTPs", () => {
    for (let i = 0; i < 20; i++) {
      const otp = generateOtp();
      expect(otp).toMatch(/^\d{6}$/);
      const num = Number(otp);
      expect(num).toBeGreaterThanOrEqual(100000);
      expect(num).toBeLessThan(1000000);
    }
  });

  it("hashes OTP with a random salt and verifies with timing-safe comparison", () => {
    const otp = "482913";
    const h1 = hashOtp(otp);
    const h2 = hashOtp(otp);

    expect(h1).not.toBe(otp);
    expect(h1).not.toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{32}:[0-9a-f]{64}$/);

    expect(verifyOtpHash(otp, h1)).toBe(true);
    expect(verifyOtpHash("000000", h1)).toBe(false);
    expect(verifyOtpHash(otp, "invalid-format")).toBe(false);
    expect(verifyOtpHash("", h1)).toBe(false);
  });

  it("issues salted-hash OTP with 5-minute TTL and deletes on successful verify", async () => {
    const before = Date.now();
    const { otp, isReviewAccount } = await issueEmailOtp("user@example.com");

    expect(isReviewAccount).toBe(false);
    expect(mockOtpStore).toHaveLength(1);
    const stored = mockOtpStore[0];
    expect(stored.otp).not.toBe(otp);
    expect(stored.attempts).toBe(0);

    const ttl = stored.expiresAt.getTime() - before;
    expect(ttl).toBeGreaterThanOrEqual(OTP_TTL_MS - 1000);
    expect(ttl).toBeLessThanOrEqual(OTP_TTL_MS + 1000);

    const ok = await verifyEmailOtp("user@example.com", otp);
    expect(ok).toBe(true);
    expect(mockOtpStore).toHaveLength(0);

    // Replay with same OTP must fail
    const replay = await verifyEmailOtp("user@example.com", otp);
    expect(replay).toBe(false);
  });

  it("enforces max 5 verification attempts", async () => {
    const { otp } = await issueEmailOtp("user@example.com");

    for (let i = 0; i < OTP_MAX_ATTEMPTS; i++) {
      const attempt = await verifyEmailOtp("user@example.com", "000000");
      expect(attempt).toBe(false);
    }

    // Even the real OTP must now fail because attempts reached 5
    const afterLimit = await verifyEmailOtp("user@example.com", otp);
    expect(afterLimit).toBe(false);
  });

  it("rejects expired OTPs", async () => {
    const { otp } = await issueEmailOtp("user@example.com");
    mockOtpStore[0].expiresAt = new Date(Date.now() - 1000);

    const ok = await verifyEmailOtp("user@example.com", otp);
    expect(ok).toBe(false);
  });

  it("disables review account by default and requires explicit env opt-in", () => {
    expect(getReviewAccountConfig()).toBeNull();

    process.env.REVIEW_ACCOUNT_ENABLED = "false";
    process.env.REVIEW_ACCOUNT_EMAIL = "reviewer@example.com";
    process.env.REVIEW_ACCOUNT_OTP = "654321";
    expect(getReviewAccountConfig()).toBeNull();

    process.env.REVIEW_ACCOUNT_ENABLED = "true";
    expect(getReviewAccountConfig()).toEqual({
      email: "reviewer@example.com",
      otp: "654321",
    });
  });

  it("contains no test@google.com or 123456 bypass in auth routes or lib/auth.ts", () => {
    const root = process.cwd();
    const filesToCheck = [
      "app/api/auth/otp/route.ts",
      "app/api/auth/send-otp/route.ts",
      "app/api/auth/verify/route.ts",
      "app/api/auth/verify-otp/route.ts",
      "lib/auth.ts",
      "lib/auth/otp.ts",
    ];

    for (const relPath of filesToCheck) {
      const content = fs.readFileSync(path.join(root, relPath), "utf8");
      expect(content).not.toContain("test@google.com");
      expect(content).not.toContain("123456");
    }
  });
});
