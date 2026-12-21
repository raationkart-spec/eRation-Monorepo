import pino from "pino";
import { randomUUID } from "crypto";

/** Keys whose values must never reach logs. Matched at the top level and one level deep. */
const SENSITIVE = [
  "otp",
  "password",
  "token",
  "accessToken",
  "refreshToken",
  "idToken",
  "authorization",
  "cookie",
  "phone",
  "customerPhone",
  "email",
  "customerEmail",
];

export const REDACT_PATHS = SENSITIVE.flatMap((k) => [k, `*.${k}`, `*.*.${k}`, `headers.${k}`]);

export function createLogger(destination?: pino.DestinationStream) {
  return pino(
    {
      level: process.env.LOG_LEVEL || (process.env.NODE_ENV === "test" ? "silent" : "info"),
      base: { service: "quickcart" },
      redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
    },
    destination
  );
}

export const logger = createLogger();

/** Reuse an upstream request id when present, otherwise mint one. */
export function getRequestId(req?: { headers: { get(name: string): string | null } }): string {
  const incoming = req?.headers.get("x-request-id") || req?.headers.get("x-vercel-id");
  if (incoming && /^[\w.:-]{1,128}$/.test(incoming)) return incoming;
  return randomUUID();
}

/** Child logger bound to a request id (and optional route name). */
export function requestLogger(
  req?: { headers: { get(name: string): string | null } },
  route?: string
) {
  return logger.child({ requestId: getRequestId(req), ...(route ? { route } : {}) });
}
