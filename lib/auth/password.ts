import crypto from "crypto";

/**
 * Creates a cryptographically secure salted scrypt hash of a password.
 * Format: "<salt_hex>:<derived_key_hex>"
 */
export function hashPassword(password: string): string {
  if (!password || typeof password !== "string" || password.length < 6) {
    throw new Error("Password must be at least 6 characters");
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const derivedKey = crypto.scryptSync(password, salt, 64);
  return `${salt}:${derivedKey.toString("hex")}`;
}

/**
 * Verifies a plaintext password against a stored salted scrypt hash in constant time.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash || typeof storedHash !== "string") {
    return false;
  }

  const parts = storedHash.split(":");
  if (parts.length !== 2) {
    return false;
  }

  const [salt, expectedKeyHex] = parts;
  try {
    const expectedKey = Buffer.from(expectedKeyHex, "hex");
    const derivedKey = crypto.scryptSync(password, salt, 64);
    return crypto.timingSafeEqual(expectedKey, derivedKey);
  } catch {
    return false;
  }
}
