import { createHash, timingSafeEqual } from "node:crypto";

/** Timing-safe check of `Authorization: Bearer <CRON_SECRET>`. False when the secret is unset. */
export function hasCronSecret(request: { headers: { get(name: string): string | null } }): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = request.headers.get("authorization") ?? "";
  // Hash both sides so lengths always match (no length oracle) before the constant-time compare.
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}
