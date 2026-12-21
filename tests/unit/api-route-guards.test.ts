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

/** Admin routes that authorise through a different, reviewed mechanism. */
const ADMIN_EXCEPTIONS: Record<string, RegExp> = {
  // Legacy: NextAuth session role (synced from the DB in the session callback) + NODE_ENV=test header shim.
  "admin/inventory/import/commit/route.ts": /role !== "ADMIN"/,
  "admin/inventory/import/preview/route.ts": /role !== "ADMIN"/,
  "admin/inventory/import/[id]/rollback/route.ts": /role !== "ADMIN"/,
};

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
      .filter((f) => !(ADMIN_EXCEPTIONS[f.rel] && f.src.includes("auth()") && ADMIN_EXCEPTIONS[f.rel].test(f.src)))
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

  it("cron routes require CRON_SECRET or an ADMIN session", () => {
    const bad = files.filter((f) => f.rel.startsWith("cron/")).filter((f) => !f.src.includes("CRON_SECRET")).map((f) => f.rel);
    expect(bad).toEqual([]);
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
