import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { getClientIp, rateLimitAsync } from "@/lib/rateLimit";

// Generous: mobile carriers (Jio/Airtel CGNAT) put many shoppers behind one IP.
export const PUBLIC_CATALOG_LIMIT = Number(process.env.PUBLIC_CATALOG_LIMIT) || 600;
export const PUBLIC_CATALOG_WINDOW_MS = 60_000;

/**
 * Coarse per-IP limiter for the public catalog/search routes (docs/SECURITY.md O4).
 * Returns a 429 response (never cached) when the caller is over the limit, otherwise null.
 * Successful responses are untouched, so their s-maxage/SWR cache headers keep working; CDN hits never
 * reach this code at all. Reads headers via next/headers so route handlers need no request argument.
 */
export async function limitPublicCatalog(scope = "catalog"): Promise<NextResponse | null> {
  let ip = "unknown";
  try {
    ip = getClientIp({ headers: await headers() });
  } catch {
    // Outside a request scope (unit tests, build-time): do not limit.
    return null;
  }
  const ok = await rateLimitAsync(`public-${scope}:${ip}`, PUBLIC_CATALOG_LIMIT, PUBLIC_CATALOG_WINDOW_MS);
  if (ok) return null;
  return NextResponse.json(
    { error: "Too many requests. Please slow down." },
    { status: 429, headers: { "Retry-After": "60", "Cache-Control": "no-store" } }
  );
}
