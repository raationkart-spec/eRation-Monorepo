import { describe, it, expect, vi, beforeEach } from "vitest";
import { assertAuthorizedRoles } from "@/lib/authGuard";

vi.mock("@/lib/auth", () => ({
  auth: vi.fn(),
}));

let mockDbUser: any = null;

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findUnique: vi.fn(async () => mockDbUser),
    },
  },
}));

import { auth } from "@/lib/auth";

describe("assertAuthorizedRoles Guard with Server-Side DB Verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDbUser = null;
  });

  it("returns 401 Unauthorized when session is missing or unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue(null as any);

    const result = await assertAuthorizedRoles(["ADMIN"]);
    expect(result.authorized).toBe(false);
    expect(result.response?.status).toBe(401);
    const body = await result.response?.json();
    expect(body.error).toContain("Authentication required");
  });

  it("returns 401 when staff account does not exist in PostgreSQL", async () => {
    vi.mocked(auth).mockResolvedValue({
      user: { id: "user_deleted", role: "ADMIN" },
    } as any);
    mockDbUser = null;

    const result = await assertAuthorizedRoles(["ADMIN"]);
    expect(result.authorized).toBe(false);
    expect(result.response?.status).toBe(401);
    const body = await result.response?.json();
    expect(body.error).toContain("Account is inactive or not found");
  });

  it("returns 401 when staff user is deactivated in PostgreSQL (isActive=false) despite valid JWT", async () => {
    // JWT claims active ADMIN, but DB record has isActive=false (deactivated staff member)
    vi.mocked(auth).mockResolvedValue({
      user: { id: "staff_deactivated", email: "fired@quickcart.com", role: "ADMIN" },
    } as any);

    mockDbUser = {
      id: "staff_deactivated",
      email: "fired@quickcart.com",
      name: "Ex-Employee",
      role: "ADMIN",
      isActive: false, // Disabled in DB
    };

    const result = await assertAuthorizedRoles(["ADMIN", "MANAGER", "CASHIER"]);
    expect(result.authorized).toBe(false);
    expect(result.response?.status).toBe(401);
    const body = await result.response?.json();
    expect(body.error).toContain("Account is inactive or not found");
  });

  it("returns 403 Forbidden on stale role escalation (JWT says ADMIN, DB says CASHIER)", async () => {
    // Stale JWT token has role: ADMIN, but database shows user was demoted to CASHIER
    vi.mocked(auth).mockResolvedValue({
      user: { id: "demoted_cashier", email: "cashier@quickcart.com", role: "ADMIN" },
    } as any);

    mockDbUser = {
      id: "demoted_cashier",
      email: "cashier@quickcart.com",
      name: "Demoted Staff",
      role: "CASHIER", // Demoted in PostgreSQL
      isActive: true,
    };

    // Attempt to access ADMIN-only endpoint
    const result = await assertAuthorizedRoles(["ADMIN"]);
    expect(result.authorized).toBe(false);
    expect(result.response?.status).toBe(403);
    const body = await result.response?.json();
    expect(body.error).toContain("Forbidden: Access requires one of [ADMIN] roles");
  });

  it("returns 403 Forbidden when customer JWT attempts to access staff roles", async () => {
    vi.mocked(auth).mockResolvedValue({
      user: { id: "cust_1", email: "customer@quickcart.com", role: "CUSTOMER" },
    } as any);

    mockDbUser = {
      id: "cust_1",
      email: "customer@quickcart.com",
      name: "Customer",
      role: "CUSTOMER",
      isActive: true,
    };

    const result = await assertAuthorizedRoles(["ADMIN", "MANAGER", "CASHIER"]);
    expect(result.authorized).toBe(false);
    expect(result.response?.status).toBe(403);
  });

  it("authorizes active staff member matching allowed DB roles", async () => {
    vi.mocked(auth).mockResolvedValue({
      user: { id: "active_admin", email: "admin@quickcart.com", role: "ADMIN" },
    } as any);

    mockDbUser = {
      id: "active_admin",
      email: "admin@quickcart.com",
      name: "Store Admin",
      role: "ADMIN",
      isActive: true,
    };

    const result = await assertAuthorizedRoles(["ADMIN"]);
    expect(result.authorized).toBe(true);
    expect(result.user).toEqual({
      id: "active_admin",
      email: "admin@quickcart.com",
      name: "Store Admin",
      role: "ADMIN",
    });
    expect(result.response).toBeUndefined();
  });

  it("fails closed with 503 on transient database error during DB user verification", async () => {
    vi.mocked(auth).mockResolvedValue({
      user: { id: "staff_db_err", email: "staff@quickcart.com", role: "ADMIN" },
    } as any);

    const { db } = await import("@/lib/db");
    vi.mocked(db.user.findUnique).mockRejectedValueOnce(new Error("Connection to PostgreSQL pool timed out"));

    const result = await assertAuthorizedRoles(["ADMIN"]);
    expect(result.authorized).toBe(false);
    expect(result.response?.status).toBe(503);
    const body = await result.response?.json();
    expect(body.error).toContain("Authentication service temporarily unavailable");
  });
});
