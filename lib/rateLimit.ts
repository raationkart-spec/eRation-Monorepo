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
