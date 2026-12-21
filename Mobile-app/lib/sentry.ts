import * as Sentry from "@sentry/react-native";

const EMAIL_RE = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const PHONE_RE = /(?<!\d)(\+?\d[\d\s-]{7,}\d)(?!\d)/g;

function maskPii(input: string): string {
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

export function scrubMobileSentryEvent<T extends object>(input: T): T {
  const event = input as any;
  if (event.request) {
    delete event.request.data;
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
    for (const v of event.exception.values) {
      if (v.value) v.value = maskPii(String(v.value));
    }
  }
  if (event.extra) event.extra = maskDeep(event.extra);
  if (event.contexts) event.contexts = maskDeep(event.contexts);
  return event as T;
}

let initialized = false;

export function initMobileSentry(): void {
  if (initialized) return;
  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN?.trim();
  if (!dsn) return;

  Sentry.init({
    dsn,
    sendDefaultPii: false,
    tracesSampleRate: 0.05,
    environment: __DEV__ ? "development" : "production",
    beforeSend: (event) => scrubMobileSentryEvent(event),
  });
  initialized = true;
}

export { Sentry };
