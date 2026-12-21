/** PII scrubbing shared by all Sentry runtimes (server, edge, browser). */
const EMAIL_RE = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const PHONE_RE = /(?<!\d)(\+?\d[\d\s-]{7,}\d)(?!\d)/g;

export function maskPii(input: string): string {
  return input
    .replace(EMAIL_RE, "$1***@$2")
    .replace(PHONE_RE, (m) => {
      const digits = m.replace(/\D/g, "");
      return digits.length >= 8 ? `${"*".repeat(digits.length - 2)}${digits.slice(-2)}` : m;
    });
}

function maskDeep(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return maskPii(value);
  if (depth > 6 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = /otp|password|token|authorization|cookie/i.test(k) ? "[Filtered]" : maskDeep(v, depth + 1);
  }
  return out;
}

export function scrubEvent<T extends object>(input: T): T {
  const event = input as any;
  if (event.request) {
    delete event.request.data; // never send request bodies
    delete event.request.cookies;
    if (event.request.headers) {
      delete event.request.headers.authorization;
      delete event.request.headers.cookie;
    }
  }
  if (event.user) {
    event.user = { id: event.user.id };
  }
  if (event.message) event.message = maskPii(String(event.message));
  if (event.exception?.values) {
    for (const v of event.exception.values) if (v.value) v.value = maskPii(String(v.value));
  }
  if (event.extra) event.extra = maskDeep(event.extra) as typeof event.extra;
  if (event.contexts) event.contexts = maskDeep(event.contexts) as typeof event.contexts;
  return event as T;
}

export const sentryCommonOptions = {
  sendDefaultPii: false,
  tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? "0.05"),
  release:
    process.env.SENTRY_RELEASE ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ||
    undefined,
  environment: process.env.VERCEL_ENV || process.env.NODE_ENV,
  beforeSend: scrubEvent,
};
