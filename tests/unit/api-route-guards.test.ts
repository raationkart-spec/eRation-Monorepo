import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Security regression guard (docs/SECURITY.md §8). Every app/api/**\/route.ts must either call a
 * known auth guard or be in the explicit allow-lists below. A NEW admin route without a guard fails
 * this test; a new public route fails until someone consciously adds it (and its rate limit) here.
 */
const ROOT = join(process.cwd(), "app/api");

const ADMIN_GUARDS = [
  "assertAuthorizedRoles(", // lib/authGuard: role + isActive re-read from the DB
  "posEndpoint(",           // lib/pos/operations: wraps assertAuthorizedRoles
  "handleSale(",            // lib/pos/saleRoute: wraps posEndpoint
  "authorizeStockAuditStaff(", // lib/stock-audit/auth: session or mobile bearer, DB role ADMIN/MANAGER
  "authenticatePosClient(", // lib/pos/terminals: hashed terminal token OR assertAuthorizedRoles(staff)
  "authenticateTerminal(",  // lib/pos/terminals: hashed terminal token bound to the terminal id
];

/** Non-admin routes and how they are protected. Anything not listed here must use an ADMIN guard. */
const OTHER_GUARDS = ["resolveRequester(", "requireRider(", "verifyMobileToken(", "auth()", "CRON_SECRET"];
const PUBLIC_ROUTES = new Set([
  "delivery-slots/route.ts", // GET only: next 3 days of available slots (no PII)
  "auth/[...nextauth]/route.ts", // NextAuth handlers
  "auth/send-otp/route.ts", "auth/otp/route.ts", "auth/verify-otp/route.ts", "auth/verify/route.ts",
  "auth/google-native/route.ts", "auth/truecaller/route.ts", // credential exchange, IP + identity rate limited
  "banners/route.ts", "bundles/route.ts", "categories/route.ts", "config/route.ts", "coupons/route.ts",
  "flash-deals/route.ts", "health/route.ts", "products/route.ts", "products/[slug]/route.ts", "products/trending/route.ts",
  "coupons/validate/route.ts", // rate limited
]);

function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? routes(p) : name === "route.ts" ? [p] : [];
  });
}

const files = routes(ROOT).map((p) => ({ rel: relative(ROOT, p), src: readFileSync(p, "utf8") }));

describe("API route authorization coverage", () => {
  it("finds the route tree", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("every /api/admin route calls a known guard", () => {
    const missing = files
      .filter((f) => f.rel.startsWith("admin/"))
      .filter((f) => !ADMIN_GUARDS.some((g) => f.src.includes(g)))
      .map((f) => f.rel);
    expect(missing, `Admin routes without assertAuthorizedRoles (or equivalent guard): ${missing.join(", ")}`).toEqual([]);
  });

  it("every non-admin route is either a known public route or uses an auth guard", () => {
    const unknown = files
      .filter((f) => !f.rel.startsWith("admin/") && !f.rel.startsWith("cron/"))
      .filter((f) => !PUBLIC_ROUTES.has(f.rel))
      .filter((f) => !OTHER_GUARDS.some((g) => f.src.includes(g)))
      .map((f) => f.rel);
    expect(unknown, `Unguarded non-admin routes (add a guard or list in PUBLIC_ROUTES): ${unknown.join(", ")}`).toEqual([]);
  });

  it("cron routes authenticate via the shared timing-safe hasCronSecret helper", () => {
    const bad = files.filter((f) => f.rel.startsWith("cron/")).filter((f) => !f.src.includes("hasCronSecret(")).map((f) => f.rel);
    expect(bad).toEqual([]);
    // No route may compare the secret itself with ===.
    const raw = files.filter((f) => /===\s*`Bearer \$\{/.test(f.src) || /process\.env\.CRON_SECRET/.test(f.src)).map((f) => f.rel);
    expect(raw).toEqual([]);
  });

  it("no route trusts client-supplied x-user-* test headers", () => {
    const shim = files.filter((f) => /headers\.get\("x-user-(role|id|email)"\)/.test(f.src)).map((f) => f.rel);
    expect(shim).toEqual([]);
  });

  it("public catalog routes are rate limited per IP", () => {
    const catalog = ["products/route.ts", "products/[slug]/route.ts", "products/trending/route.ts", "categories/route.ts",
      "banners/route.ts", "bundles/route.ts", "flash-deals/route.ts", "config/route.ts", "coupons/route.ts", "delivery-slots/route.ts"];
    const unlimited = files.filter((f) => catalog.includes(f.rel)).filter((f) => !f.src.includes("limitPublicCatalog(")).map((f) => f.rel);
    expect(unlimited).toEqual([]);
  });

  it("public-list entries still exist (keeps the allow-list honest)", () => {
    const have = new Set(files.map((f) => f.rel));
    expect([...PUBLIC_ROUTES].filter((r) => !have.has(r))).toEqual([]);
  });

  it("admin responses never echo raw error.message from a 500 handler", () => {
    const leaks = files
      .filter((f) => f.rel.startsWith("admin/"))
      .filter((f) => /error: (error|err|e)\.message \|\|/.test(f.src))
      .map((f) => f.rel);
    expect(leaks).toEqual([]);
  });
});
