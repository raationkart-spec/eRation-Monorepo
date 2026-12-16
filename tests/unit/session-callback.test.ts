import { describe, it, expect, vi } from "vitest";
import { syncSessionUser, type SessionObject } from "@/lib/auth/session";

describe("Session Callback Inactive/Deleted Downgrade & Fail-Closed Protection", () => {
  it("keeps active ADMIN role when user is found and isActive is true", async () => {
    const session: SessionObject = { user: { id: "admin_1", name: "Active Admin", email: "admin@quickcart.com" } };
    const token = { id: "admin_1", role: "ADMIN" as const };

    const mockQueryUser = vi.fn().mockResolvedValue({
      role: "ADMIN" as const,
      isActive: true,
    });

    const result = await syncSessionUser(session, token, mockQueryUser);
    expect(result.user?.role).toBe("ADMIN");
    expect(result.user?.isActive).toBe(true);
    expect(mockQueryUser).toHaveBeenCalledWith("admin_1");
  });

  it("downgrades role to CUSTOMER and sets isActive=false when DB user is deactivated (isActive=false)", async () => {
    // JWT token claims ADMIN, but employee was deactivated in DB
    const session: SessionObject = { user: { id: "fired_admin", name: "Fired Admin", email: "fired@quickcart.com" } };
    const token = { id: "fired_admin", role: "ADMIN" as const };

    const mockQueryUser = vi.fn().mockResolvedValue({
      role: "ADMIN" as const,
      isActive: false, // Inactive in DB
    });

    const result = await syncSessionUser(session, token, mockQueryUser);
    // Never fall back to stale privileged JWT role!
    expect(result.user?.role).toBe("CUSTOMER");
    expect(result.user?.isActive).toBe(false);
  });

  it("downgrades role to CUSTOMER and sets isActive=false when DB user no longer exists (null)", async () => {
    // User deleted from DB
    const session: SessionObject = { user: { id: "deleted_user", name: "Deleted", email: "deleted@quickcart.com" } };
    const token = { id: "deleted_user", role: "ADMIN" as const };

    const mockQueryUser = vi.fn().mockResolvedValue(null);

    const result = await syncSessionUser(session, token, mockQueryUser);
    expect(result.user?.role).toBe("CUSTOMER");
    expect(result.user?.isActive).toBe(false);
  });

  it("fails closed on transient database error by downgrading role and setting isActive=false", async () => {
    // DB connection fails or times out
    const session: SessionObject = { user: { id: "admin_transient", name: "Admin", email: "admin@quickcart.com" } };
    const token = { id: "admin_transient", role: "ADMIN" as const };

    const mockQueryUser = vi.fn().mockRejectedValue(new Error("Connection to PostgreSQL lost"));

    const result = await syncSessionUser(session, token, mockQueryUser);
    // Never present stale privileged admin UI when DB cannot verify active status
    expect(result.user?.role).toBe("CUSTOMER");
    expect(result.user?.isActive).toBe(false);
  });

  it("updates role when database role changes (e.g. promoted or demoted in DB)", async () => {
    const session: SessionObject = { user: { id: "staff_1", name: "Staff" } };
    const token = { id: "staff_1", role: "CASHIER" as const };

    const mockQueryUser = vi.fn().mockResolvedValue({
      role: "MANAGER" as const, // Promoted in DB
      isActive: true,
    });

    const result = await syncSessionUser(session, token, mockQueryUser);
    expect(result.user?.role).toBe("MANAGER");
    expect(result.user?.isActive).toBe(true);
  });
});
