import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { hasCronSecret } from "@/lib/cronAuth";
import { sniffImage } from "@/lib/imageSniff";

const req = (authorization?: string) => ({ headers: { get: (n: string) => (n === "authorization" ? authorization ?? null : null) } });

describe("hasCronSecret", () => {
  const old = process.env.CRON_SECRET;
  afterEach(() => { process.env.CRON_SECRET = old; if (old === undefined) delete process.env.CRON_SECRET; });
  it("accepts the exact bearer secret", () => {
    process.env.CRON_SECRET = "s3cret-value";
    expect(hasCronSecret(req("Bearer s3cret-value"))).toBe(true);
  });
  it("rejects wrong, short, long, missing and unset", () => {
    process.env.CRON_SECRET = "s3cret-value";
    for (const h of ["Bearer nope", "Bearer s3cret-valu", "Bearer s3cret-valueX", "s3cret-value", "", undefined]) {
      expect(hasCronSecret(req(h))).toBe(false);
    }
    delete process.env.CRON_SECRET;
    expect(hasCronSecret(req("Bearer undefined"))).toBe(false);
    expect(hasCronSecret(req("Bearer "))).toBe(false);
  });
});

describe("sniffImage", () => {
  const pad = (b: number[]) => Buffer.from([...b, ...new Array(16).fill(0)]);
  it("detects png/jpg/webp/avif by magic bytes", () => {
    expect(sniffImage(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.ext).toBe(".png");
    expect(sniffImage(pad([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe(".jpg");
    expect(sniffImage(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))?.ext).toBe(".webp");
    expect(sniffImage(Buffer.from("\0\0\0\x18ftypavif\0\0\0\0"))?.ext).toBe(".avif");
  });
  it("rejects svg, html, gif and empty", () => {
    expect(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull();
    expect(sniffImage(Buffer.from("<html></html>"))).toBeNull();
    expect(sniffImage(Buffer.from("GIF89a......."))).toBeNull();
    expect(sniffImage(Buffer.alloc(0))).toBeNull();
  });
});
