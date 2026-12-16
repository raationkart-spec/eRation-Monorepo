import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { PATCH, DELETE } from "@/app/api/admin/staff/[id]/route";

vi.mock("@/lib/auth", () => ({
  auth: vi.fn(),
}));

let mockUsers: Record<string, any> = {};

vi.mock("@/lib/db", () => {
  const mockDb: any = {
    user: {
      findUnique: vi.fn(async ({ where }) => mockUsers[where.id] || null),
      count: vi.fn(async ({ where }) => {
        return Object.values(mockUsers).filter((u: any) => {
          let matches = true;
          if (where.role && u.role !== where.role) matches = false;
          if (where.isActive !== undefined && u.isActive !== where.isActive) matches = false;
          return matches;
        }).length;
      }),
      update: vi.fn(async ({ where, data }) => {
        const user = mockUsers[where.id];
        if (!user) throw new Error("User not found");
        mockUsers[where.id] = { ...user, ...data, updatedAt: new Date() };
        return mockUsers[where.id];
      }),
    },
    $transaction: vi.fn(async (cb, options) => await cb(mockDb)),
  };
  return { db: mockDb };
});

import { auth } from "@/lib/auth";

describe("Staff Management /api/admin/staff/[id] Self-Protection & Last-Admin Safeguards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUsers = {
      admin_1: {
        id: "admin_1",
        email: "admin1@quickcart.com",
        name: "Primary Admin",
        role: "ADMIN",
        isActive: true,
      },
      admin_2: {
        id: "admin_2",
        email: "admin2@quickcart.com",
        name: "Secondary Admin",
        role: "ADMIN",
        isActive: true,
      },
      cashier_1: {
        id: "cashier_1",
        email: "cashier1@quickcart.com",
        name: "Cashier One",
        role: "CASHIER",
        isActive: true,
      },
    };
  });

  describe("PATCH /api/admin/staff/[id]", () => {
    it("prevents an active admin from disabling their own account (self-disable)", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "admin_1", email: "admin1@quickcart.com", role: "ADMIN" },
      } as any);

      const req = new NextRequest("http://localhost:3000/api/admin/staff/admin_1", {
        method: "PATCH",
        body: JSON.stringify({ isActive: false }),
      });

      const res = await PATCH(req, { params: Promise.resolve({ id: "admin_1" }) });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Cannot disable your own active administrator account");
      expect(mockUsers["admin_1"].isActive).toBe(true);
    });

    it("prevents an active admin from demoting their own role (self-demotion)", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "admin_1", email: "admin1@quickcart.com", role: "ADMIN" },
      } as any);

      const req = new NextRequest("http://localhost:3000/api/admin/staff/admin_1", {
        method: "PATCH",
        body: JSON.stringify({ role: "CASHIER" }),
      });

      const res = await PATCH(req, { params: Promise.resolve({ id: "admin_1" }) });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Cannot demote your own administrator account");
      expect(mockUsers["admin_1"].role).toBe("ADMIN");
    });

    it("prevents disabling the last remaining active admin", async () => {
      // Keep only one active admin in database
      delete mockUsers["admin_2"];

      vi.mocked(auth).mockResolvedValue({
        user: { id: "admin_1", email: "admin1@quickcart.com", role: "ADMIN" },
      } as any);

      // Attempt to disable admin_1 (even if called from another authenticated admin session, e.g. third party)
      const req = new NextRequest("http://localhost:3000/api/admin/staff/admin_1", {
        method: "PATCH",
        body: JSON.stringify({ isActive: false }),
      });

      const res = await PATCH(req, { params: Promise.resolve({ id: "admin_1" }) });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toBeDefined();
      expect(mockUsers["admin_1"].isActive).toBe(true);
    });

    it("prevents demoting another admin when that target is the last active admin", async () => {
      // admin_2 is the only active admin; admin_1 is deactivated
      mockUsers["admin_1"].isActive = false;

      vi.mocked(auth).mockResolvedValue({
        user: { id: "admin_2", email: "admin2@quickcart.com", role: "ADMIN" },
      } as any);

      // Suppose someone attempts to demote admin_2
      const req = new NextRequest("http://localhost:3000/api/admin/staff/admin_2", {
        method: "PATCH",
        body: JSON.stringify({ role: "MANAGER" }),
      });

      const res = await PATCH(req, { params: Promise.resolve({ id: "admin_2" }) });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Cannot demote your own administrator account");
      expect(mockUsers["admin_2"].role).toBe("ADMIN");
    });

    it("allows updating another staff member role and active status when multiple admins exist", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "admin_1", email: "admin1@quickcart.com", role: "ADMIN" },
      } as any);

      const req = new NextRequest("http://localhost:3000/api/admin/staff/cashier_1", {
        method: "PATCH",
        body: JSON.stringify({ role: "MANAGER", name: "Promoted Manager" }),
      });

      const res = await PATCH(req, { params: Promise.resolve({ id: "cashier_1" }) });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.staff.role).toBe("MANAGER");
      expect(data.staff.name).toBe("Promoted Manager");
    });
  });

  describe("DELETE /api/admin/staff/[id]", () => {
    it("prevents an admin from deleting or disabling themselves", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "admin_1", email: "admin1@quickcart.com", role: "ADMIN" },
      } as any);

      const req = new NextRequest("http://localhost:3000/api/admin/staff/admin_1", {
        method: "DELETE",
      });

      const res = await DELETE(req, { params: Promise.resolve({ id: "admin_1" }) });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Cannot disable or delete your own active administrator account");
      expect(mockUsers["admin_1"].isActive).toBe(true);
    });

    it("prevents disabling the last active admin if active count is 1", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "admin_1", email: "admin1@quickcart.com", role: "ADMIN" },
      } as any);

      // Force count to 1 to simulate a concurrent deactivation of other admins
      const { db } = await import("@/lib/db");
      vi.mocked(db.user.count).mockResolvedValueOnce(1);

      const req = new NextRequest("http://localhost:3000/api/admin/staff/admin_2", {
        method: "DELETE",
      });

      const res = await DELETE(req, { params: Promise.resolve({ id: "admin_2" }) });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Cannot disable or delete the last active administrator");
      expect(mockUsers["admin_2"].isActive).toBe(true);
    });

    it("successfully soft-disables another staff member when conditions are met", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "admin_1", email: "admin1@quickcart.com", role: "ADMIN" },
      } as any);

      const req = new NextRequest("http://localhost:3000/api/admin/staff/cashier_1", {
        method: "DELETE",
      });

      const res = await DELETE(req, { params: Promise.resolve({ id: "cashier_1" }) });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(mockUsers["cashier_1"].isActive).toBe(false);
    });
  });

  describe("Transaction Options & Error Sanitization", () => {
    it("executes PATCH with Serializable isolation level and bounded timeouts", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "admin_1", email: "admin1@quickcart.com", role: "ADMIN" },
      } as any);

      const { db } = await import("@/lib/db");
      const req = new NextRequest("http://localhost:3000/api/admin/staff/cashier_1", {
        method: "PATCH",
        body: JSON.stringify({ name: "Updated Cashier" }),
      });

      const res = await PATCH(req, { params: Promise.resolve({ id: "cashier_1" }) });
      expect(res.status).toBe(200);

      // Verify db.$transaction was called with Serializable isolation
      const lastCall = vi.mocked(db.$transaction).mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      const options = lastCall?.[1];
      expect(options?.isolationLevel).toBe("Serializable");
      expect(options?.maxWait).toBe(5000);
      expect(options?.timeout).toBe(5000);
    });

    it("executes DELETE with Serializable isolation level and bounded timeouts", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "admin_1", email: "admin1@quickcart.com", role: "ADMIN" },
      } as any);

      const { db } = await import("@/lib/db");
      const req = new NextRequest("http://localhost:3000/api/admin/staff/cashier_1", {
        method: "DELETE",
      });

      const res = await DELETE(req, { params: Promise.resolve({ id: "cashier_1" }) });
      expect(res.status).toBe(200);

      const lastCall = vi.mocked(db.$transaction).mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      const options = lastCall?.[1];
      expect(options?.isolationLevel).toBe("Serializable");
      expect(options?.maxWait).toBe(5000);
      expect(options?.timeout).toBe(5000);
    });

    it("converts exhausted serialization conflict (P2034) to sanitized 409 without leaking Prisma details", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "admin_1", email: "admin1@quickcart.com", role: "ADMIN" },
      } as any);

      const { db } = await import("@/lib/db");
      vi.mocked(db.$transaction).mockRejectedValue({
        code: "P2034",
        message: "Transaction failed due to a write conflict or a deadlock. Please retry your transaction",
        clientVersion: "6.19.3",
        stack: "PrismaClientKnownRequestError: stack trace that should never leak to clients...",
      });

      const req = new NextRequest("http://localhost:3000/api/admin/staff/cashier_1", {
        method: "PATCH",
        body: JSON.stringify({ role: "MANAGER" }),
      });

      const res = await PATCH(req, { params: Promise.resolve({ id: "cashier_1" }) });
      expect(res.status).toBe(409);
      const data = await res.json();
      expect(data.error).toBe("Administrative operation conflict due to concurrent modification. Please retry.");
      // Ensure no raw Prisma internals or stack leaked
      expect(data.stack).toBeUndefined();
      expect(data.code).toBeUndefined();
      expect(data.clientVersion).toBeUndefined();
    });

    it("converts database connection pool timeout (P2024) to sanitized 503", async () => {
      vi.mocked(auth).mockResolvedValue({
        user: { id: "admin_1", email: "admin1@quickcart.com", role: "ADMIN" },
      } as any);

      const { db } = await import("@/lib/db");
      vi.mocked(db.$transaction).mockRejectedValue({
        code: "P2024",
        message: "Timed out fetching a connection from the pool",
      });

      const req = new NextRequest("http://localhost:3000/api/admin/staff/cashier_1", {
        method: "DELETE",
      });

      const res = await DELETE(req, { params: Promise.resolve({ id: "cashier_1" }) });
      expect(res.status).toBe(503);
      expect(res.headers.get("Retry-After")).toBe("1");
      const data = await res.json();
      expect(data.error).toBe("Database service temporarily busy. Please retry shortly.");
      expect(data.code).toBeUndefined();
    });
  });
});

