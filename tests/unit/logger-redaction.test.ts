import { describe, it, expect } from "vitest";
import { Writable } from "stream";
import { createLogger, getRequestId } from "@/lib/logger";
import { maskPii, scrubEvent } from "@/lib/sentryScrub";

function capture() {
  const lines: string[] = [];
  const dest = new Writable({
    write(chunk, _e, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  const prev = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = "info";
  const log = createLogger(dest);
  process.env.LOG_LEVEL = prev;
  return { log, lines };
}

describe("logger redaction", () => {
  it("redacts sensitive keys at several depths and emits JSON", () => {
    const { log, lines } = capture();
    log.info(
      {
        otp: "123456",
        password: "hunter2",
        user: { email: "a@b.com", phone: "9876543210", id: "u1" },
        headers: { authorization: "Bearer abc" },
        req: { body: { token: "tok-secret" } },
      },
      "hello"
    );
    const out = lines.join("");
    const parsed = JSON.parse(out);
    expect(parsed.msg).toBe("hello");
    expect(parsed.user.id).toBe("u1");
    for (const secret of ["123456", "hunter2", "a@b.com", "9876543210", "Bearer abc", "tok-secret"]) {
      expect(out).not.toContain(secret);
    }
    expect(parsed.otp).toBe("[REDACTED]");
  });

  it("reuses a valid incoming request id and mints one otherwise", () => {
    const h = (v: string | null) => ({ headers: { get: () => v } });
    expect(getRequestId(h("abc-123"))).toBe("abc-123");
    expect(getRequestId(h("bad id!\n"))).toMatch(/^[0-9a-f-]{36}$/);
    expect(getRequestId()).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("sentry scrubbing", () => {
  it("masks email and phone and drops request bodies", () => {
    expect(maskPii("contact john.doe@example.com or +91 98765 43210")).not.toMatch(/john\.doe|98765/);
    const ev = scrubEvent({
      request: { data: { otp: "1" }, headers: { authorization: "x", accept: "y" } },
      user: { id: "1", email: "a@b.com" },
      message: "fail for a@b.com",
    } as any);
    expect(ev.request.data).toBeUndefined();
    expect(ev.request.headers.authorization).toBeUndefined();
    expect(ev.user).toEqual({ id: "1" });
    expect(ev.message).not.toContain("a@b.com");
  });
});
