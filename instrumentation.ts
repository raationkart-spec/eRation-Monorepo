import * as Sentry from "@sentry/nextjs";
import { sentryCommonOptions } from "@/lib/sentryScrub";

/** Sentry is a no-op unless SENTRY_DSN is configured. */
export async function register() {
  const dsn = process.env.SENTRY_DSN;
  if (dsn && (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge")) {
    Sentry.init({ dsn, ...sentryCommonOptions });
  }
  warnIfUpstashMissing();
}

/** Upstash is REQUIRED in production: without it every rate limit is per-serverless-instance. */
function warnIfUpstashMissing() {
  if (process.env.NODE_ENV !== "production" || process.env.VERCEL_ENV !== "production") return;
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) return;
  const message =
    "UPSTASH_REDIS_REST_URL/UPSTASH_REDIS_REST_TOKEN missing in production: rate limiting (login, OTP, checkout, public catalog) is per-instance and effectively disabled";
  console.error(`[CRITICAL] ${message}`);
  if (process.env.SENTRY_DSN) Sentry.captureMessage(message, "error");
}

export const onRequestError = process.env.SENTRY_DSN ? Sentry.captureRequestError : undefined;
