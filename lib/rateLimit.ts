import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

const hits = new Map<string, { count: number; resetAt: number }>();

const MAX_STORE_ENTRIES = 5_000;
let lastPruneAt = 0;

function pruneExpired(now: number): void {
  // Prune at most once every 30s unless the store hits the hard cap
  if (hits.size < MAX_STORE_ENTRIES && now - lastPruneAt < 30_000) {
    return;
  }
  lastPruneAt = now;
  for (const [k, v] of hits.entries()) {
    if (now > v.resetAt) {
      hits.delete(k);
    }
  }
  // Hard cap: evict oldest inserted keys if still above MAX_STORE_ENTRIES
  if (hits.size >= MAX_STORE_ENTRIES) {
    const toRemove = hits.size - MAX_STORE_ENTRIES + 1;
    let removed = 0;
    for (const k of hits.keys()) {
      hits.delete(k);
      removed += 1;
      if (removed >= toRemove) break;
    }
  }
}

/**
 * Bounded, zero-dependency in-memory rate limiter (no Redis required).
 * Automatically prunes expired keys and enforces a hard 5,000-entry memory cap
 * so long-lived Node/store processes never leak heap.
 */
export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  pruneExpired(now);

  const entry = hits.get(key);

  if (!entry || now > entry.resetAt) {
    hits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }

  if (entry.count >= limit) return false;

  entry.count += 1;
  return true;
}

export function resetRateLimit(key?: string): void {
  if (key) {
    hits.delete(key);
  } else {
    hits.clear();
  }
}

export function getRateLimitStoreSize(): number {
  return hits.size;
}

// ---------------------------------------------------------------------------
// Distributed (Upstash Redis) limiter. Enabled only when both env vars are set;
// otherwise `rateLimitAsync` transparently uses the in-memory limiter above.
// ---------------------------------------------------------------------------

const REDIS_TIMEOUT_MS = 1500;
let redisClient: Redis | null | undefined;
const limiterCache = new Map<string, Ratelimit>();

export function getRedis(): Redis | null {
  if (redisClient !== undefined) return redisClient;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  redisClient = url && token ? new Redis({ url, token, retry: { retries: 1, backoff: () => 50 } }) : null;
  return redisClient;
}

export function isRedisConfigured(): boolean {
  return getRedis() !== null;
}

/** Test helper: forget cached clients/limiters (e.g. after changing env vars). */
export function resetRateLimitBackend(): void {
  redisClient = undefined;
  limiterCache.clear();
}

function getLimiter(redis: Redis, limit: number, windowMs: number): Ratelimit {
  const id = `${limit}:${windowMs}`;
  let rl = limiterCache.get(id);
  if (!rl) {
    rl = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(limit, `${windowMs} ms`),
      prefix: "qc:rl",
    });
    limiterCache.set(id, rl);
  }
  return rl;
}

/**
 * Async rate limiter. Returns true when the request is allowed.
 * Uses Upstash Redis (sliding window) when configured, else the in-memory
 * limiter. If Redis errors at runtime we fail open to the in-memory limiter
 * so an outage never blocks logins or checkout.
 */
export async function rateLimitAsync(
  key: string,
  limit: number,
  windowMs: number
): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return rateLimit(key, limit, windowMs);
  try {
    const res = await Promise.race([
      getLimiter(redis, limit, windowMs).limit(key),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("rate limit timeout")), REDIS_TIMEOUT_MS)
      ),
    ]);
    return res.success;
  } catch {
    return rateLimit(key, limit, windowMs);
  }
}

/** Best-effort client IP from proxy headers (Vercel sets x-forwarded-for). */
export function getClientIp(req: { headers: { get(name: string): string | null } }): string {
  const xff = req.headers.get("x-forwarded-for");
  return (xff ? xff.split(",")[0].trim() : req.headers.get("x-real-ip")) || "unknown";
}
