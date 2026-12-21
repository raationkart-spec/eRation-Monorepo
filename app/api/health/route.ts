import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getRedis } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

type ComponentStatus = { status: "ok" | "down" | "disabled"; latencyMs?: number };

const CHECK_TIMEOUT_MS = 3000;

function withTimeout<T>(p: PromiseLike<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    Promise.resolve(p).then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

async function check(fn: () => PromiseLike<unknown>): Promise<ComponentStatus> {
  const started = Date.now();
  try {
    await withTimeout(fn(), CHECK_TIMEOUT_MS);
    return { status: "ok", latencyMs: Date.now() - started };
  } catch {
    // Never echo error text: it can contain hostnames or connection details.
    return { status: "down", latencyMs: Date.now() - started };
  }
}

/**
 * GET /api/health
 * Liveness + dependency check for uptime monitors and the POS terminal's
 * buildId polling. 200 when all configured components are up, else 503.
 */
export async function GET() {
  const buildId =
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.VERCEL_DEPLOYMENT_ID ||
    process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ||
    "dev";

  const redis = getRedis();
  const [database, redisStatus] = await Promise.all([
    check(() => db.$queryRaw`SELECT 1`),
    redis ? check(() => redis.ping()) : Promise.resolve<ComponentStatus>({ status: "disabled" }),
  ]);

  const ok = database.status === "ok" && redisStatus.status !== "down";

  return NextResponse.json(
    {
      ok,
      buildId,
      timestamp: new Date().toISOString(),
      components: { database, redis: redisStatus },
    },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}
