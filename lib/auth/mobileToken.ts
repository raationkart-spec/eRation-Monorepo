import crypto from "crypto";

export interface MobileTokenPayload {
  sub: string; // userId
  email?: string | null;
  phone?: string | null;
  role: string;
  iat: number;
  exp: number;
}

const DEFAULT_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

function getSigningSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (secret && secret.length >= 16) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET must be configured in production for mobile JWT signing");
  }
  return "quickcart-dev-mobile-jwt-secret-change-me";
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(input: string): string {
  const padLen = (4 - (input.length % 4)) % 4;
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
  return Buffer.from(padded, "base64").toString("utf8");
}

/**
 * Issues a compact HMAC-SHA256 signed JWT for native mobile clients.
 */
export function signMobileToken(
  user: { id: string; email?: string | null; phone?: string | null; role?: string | null },
  ttlSeconds = DEFAULT_TTL_SECONDS
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload: MobileTokenPayload = {
    sub: user.id,
    email: user.email ?? null,
    phone: user.phone ?? null,
    role: user.role || "CUSTOMER",
    iat: now,
    exp: now + ttlSeconds,
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const data = `${header}.${encodedPayload}`;
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(data)
    .digest();
  return `${data}.${base64UrlEncode(sig)}`;
}

/**
 * Verifies an Authorization header (`Bearer <token>`) or raw token string.
 * Returns null if missing, malformed, tampered, or expired.
 */
export function verifyMobileToken(authHeaderOrToken?: string | null): MobileTokenPayload | null {
  if (!authHeaderOrToken || typeof authHeaderOrToken !== "string") return null;

  const raw = authHeaderOrToken.startsWith("Bearer ")
    ? authHeaderOrToken.slice(7).trim()
    : authHeaderOrToken.trim();

  const parts = raw.split(".");
  if (parts.length !== 3) return null;

  const [headerPart, payloadPart, sigPart] = parts;
  if (!headerPart || !payloadPart || !sigPart) return null;

  try {
    const data = `${headerPart}.${payloadPart}`;
    const expectedSig = base64UrlEncode(
      crypto.createHmac("sha256", getSigningSecret()).update(data).digest()
    );

    const a = Buffer.from(sigPart);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const payload = JSON.parse(base64UrlDecode(payloadPart)) as MobileTokenPayload;
    if (!payload.sub || typeof payload.exp !== "number") return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;

    return payload;
  } catch {
    return null;
  }
}
