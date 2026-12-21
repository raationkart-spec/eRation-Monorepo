import { describe, it, expect, vi, beforeEach } from "vitest";

const queryRaw = vi.fn();
vi.mock("@/lib/db", () => ({ db: { $queryRaw: (...a: unknown[]) => queryRaw(...a) } }));
import { GET } from "@/app/api/health/route";

describe("GET /api/health", () => {
  beforeEach(() => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    queryRaw.mockReset();
  });

  it("200 with redis disabled when DB is up", async () => {
    queryRaw.mockResolvedValue([1]);
    const res = await GET();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.components.database.status).toBe("ok");
    expect(body.components.redis.status).toBe("disabled");
  });

  it("503 and no error details when DB is down", async () => {
    queryRaw.mockRejectedValue(new Error("connect ECONNREFUSED postgres://u:pw@host/db"));
    const res = await GET();
    const text = JSON.stringify(await res.json());
    expect(res.status).toBe(503);
    expect(text).toContain('"down"');
    expect(text).not.toContain("postgres://");
    expect(text).not.toContain("ECONNREFUSED");
  });
});
