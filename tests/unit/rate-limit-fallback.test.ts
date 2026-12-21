import { describe, it, expect, beforeEach } from "vitest";
import {
  rateLimitAsync,
  resetRateLimit,
  resetRateLimitBackend,
  isRedisConfigured,
} from "@/lib/rateLimit";

describe("rateLimitAsync in-memory fallback", () => {
  beforeEach(() => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    resetRateLimitBackend();
    resetRateLimit();
  });

  it("is not using Redis without env vars", () => {
    expect(isRedisConfigured()).toBe(false);
  });

  it("allows up to the limit then blocks", async () => {
    for (let i = 0; i < 3; i++) expect(await rateLimitAsync("k1", 3, 60_000)).toBe(true);
    expect(await rateLimitAsync("k1", 3, 60_000)).toBe(false);
  });

  it("tracks keys independently", async () => {
    expect(await rateLimitAsync("a", 1, 60_000)).toBe(true);
    expect(await rateLimitAsync("b", 1, 60_000)).toBe(true);
    expect(await rateLimitAsync("a", 1, 60_000)).toBe(false);
  });

  it("falls back to memory when only one Redis var is set", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
    resetRateLimitBackend();
    expect(isRedisConfigured()).toBe(false);
    expect(await rateLimitAsync("c", 1, 60_000)).toBe(true);
    expect(await rateLimitAsync("c", 1, 60_000)).toBe(false);
  });

  it("fails open to memory limiter when Redis is unreachable", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "http://127.0.0.1:1";
    process.env.UPSTASH_REDIS_REST_TOKEN = "x";
    resetRateLimitBackend();
    expect(isRedisConfigured()).toBe(true);
    expect(await rateLimitAsync("d", 1, 60_000)).toBe(true);
    expect(await rateLimitAsync("d", 1, 60_000)).toBe(false);
  });
});
