import crypto from "node:crypto";
import { db } from "@/lib/db";

export const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const OTP_MAX_ATTEMPTS = 5;

/**
 * Generates a cryptographically secure 6-digit numeric OTP.
 */
export function generateOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

/**
 * Hashes an OTP with a random 16-byte salt using SHA-256.
 * Stored format: `<saltHex>:<hashHex>`.
 */
export function hashOtp(otp: string, salt?: string): string {
  const actualSalt = salt ?? crypto.randomBytes(16).toString("hex");
  const hash = crypto
    .createHash("sha256")
    .update(`${actualSalt}:${otp}`)
    .digest("hex");
  return `${actualSalt}:${hash}`;
}

/**
 * Verifies a plaintext OTP against a stored `<saltHex>:<hashHex>` string
 * using constant-time comparison.
 */
export function verifyOtpHash(otp: string, storedHash: string): boolean {
  if (!otp || !storedHash) return false;
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;

  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex || !/^[0-9a-f]+$/i.test(expectedHex)) {
    return false;
  }

  const actualHex = crypto
    .createHash("sha256")
    .update(`${salt}:${otp}`)
    .digest("hex");

  const actualBuf = Buffer.from(actualHex, "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Returns optional app-store review account credentials only when explicitly
 * enabled via environment variables. Never enabled by default.
 */
export function getReviewAccountConfig(): { email: string; otp: string } | null {
  if (process.env.REVIEW_ACCOUNT_ENABLED !== "true") {
    return null;
  }
  const email = process.env.REVIEW_ACCOUNT_EMAIL?.toLowerCase().trim();
  const otp = process.env.REVIEW_ACCOUNT_OTP?.trim();
  if (!email || !otp) {
    return null;
  }
  return { email, otp };
}

/**
 * Issues a new OTP for the given normalized email, replacing any prior OTPs
 * and storing only the salted SHA-256 hash with a 5-minute TTL.
 */
export async function issueEmailOtp(
  cleanEmail: string
): Promise<{ otp: string; isReviewAccount: boolean }> {
  const reviewConfig = getReviewAccountConfig();
  const isReviewAccount = Boolean(
    reviewConfig && reviewConfig.email === cleanEmail
  );
  const otp = isReviewAccount && reviewConfig ? reviewConfig.otp : generateOtp();
  const hashedOtp = hashOtp(otp);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  await db.emailOtp.deleteMany({
    where: { email: cleanEmail },
  });

  await db.emailOtp.create({
    data: {
      email: cleanEmail,
      otp: hashedOtp,
      attempts: 0,
      expiresAt,
    },
  });

  return { otp, isReviewAccount };
}

/**
 * Verifies an OTP for the given normalized email.
 * Enforces 5-minute TTL, max 5 attempts, timing-safe hash comparison,
 * and deletes the OTP record upon successful verification.
 */
export async function verifyEmailOtp(
  cleanEmail: string,
  otp: string
): Promise<boolean> {
  const trimmedOtp = typeof otp === "string" ? otp.trim() : "";
  if (!cleanEmail || !trimmedOtp) {
    return false;
  }

  const record = await db.emailOtp.findFirst({
    where: { email: cleanEmail },
    orderBy: { createdAt: "desc" },
  });

  if (!record) {
    return false;
  }

  if (record.expiresAt <= new Date() || record.attempts >= OTP_MAX_ATTEMPTS) {
    await db.emailOtp.deleteMany({ where: { id: record.id } });
    return false;
  }

  const isMatch = verifyOtpHash(trimmedOtp, record.otp);
  if (!isMatch) {
    await db.emailOtp.update({
      where: { id: record.id },
      data: { attempts: { increment: 1 } },
    });
    return false;
  }

  // Delete atomically guarded by attempts & expiry to prevent concurrent reuse
  const deleted = await db.emailOtp.deleteMany({
    where: {
      id: record.id,
      attempts: { lt: OTP_MAX_ATTEMPTS },
      expiresAt: { gt: new Date() },
    },
  });

  return deleted.count > 0;
}
