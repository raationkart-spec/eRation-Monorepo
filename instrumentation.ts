import * as Sentry from "@sentry/nextjs";
import { sentryCommonOptions } from "@/lib/sentryScrub";

/** Sentry is a no-op unless SENTRY_DSN is configured. */
export async function register() {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;
  if (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge") {
    Sentry.init({ dsn, ...sentryCommonOptions });
  }
}

export const onRequestError = process.env.SENTRY_DSN ? Sentry.captureRequestError : undefined;
