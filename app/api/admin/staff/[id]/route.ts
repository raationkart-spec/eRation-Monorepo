import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { hashPassword } from "@/lib/auth/password";
import {
  runWithTransactionRetry,
  isRetryableDatabaseError,
} from "@/lib/inventory/concurrency";
import type { Role } from "@/lib/types";

const ALLOWED_STAFF_ROLES: Role[] = ["ADMIN", "MANAGER", "CASHIER"];
export const maxDuration = 30;

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN"]);
    if (!authCheck.authorized) {
      return authCheck.response!;
    }

    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const { name, role, isActive, password } = body;

    const executePatchTransaction = async () => {
      return await db.$transaction(
        async (tx) => {
          const existingUser = await tx.user.findUnique({
            where: { id },
          });

          if (!existingUser) {
            return NextResponse.json({ error: "Staff member not found" }, { status: 404 });
          }

          const isSelf = authCheck.user?.id === id;
          let assignedRole: Role | undefined = undefined;

          if (role !== undefined) {
            assignedRole = String(role).toUpperCase() as Role;
            if (!ALLOWED_STAFF_ROLES.includes(assignedRole)) {
              return NextResponse.json(
                { error: `Role must be one of: ${ALLOWED_STAFF_ROLES.join(", ")}` },
                { status: 400 }
              );
            }
          }

          // Safety: Prevent admin from disabling or demoting their own account
          if (isSelf) {
            if (isActive === false) {
              return NextResponse.json(
                { error: "Cannot disable your own active administrator account" },
                { status: 400 }
              );
            }
            if (assignedRole !== undefined && assignedRole !== "ADMIN") {
              return NextResponse.json(
                { error: "Cannot demote your own administrator account" },
                { status: 400 }
              );
            }
          }

          // Safety: Prevent disabling or demoting the last active ADMIN
          const isTargetActiveAdmin = existingUser.role === "ADMIN" && existingUser.isActive;
          const isDisabling = isActive === false && existingUser.isActive;
          const isDemoting =
            assignedRole !== undefined && assignedRole !== "ADMIN" && existingUser.role === "ADMIN";

          if (isTargetActiveAdmin && (isDisabling || isDemoting)) {
            const activeAdminCount = await tx.user.count({
              where: { role: "ADMIN", isActive: true },
            });
            if (activeAdminCount <= 1) {
              return NextResponse.json(
                { error: "Cannot disable or demote the last active administrator" },
                { status: 400 }
              );
            }
          }

          const updateData: any = {};

          if (name !== undefined) {
            updateData.name = String(name).trim();
          }

          if (assignedRole !== undefined) {
            updateData.role = assignedRole;
          }

          if (typeof isActive === "boolean") {
            updateData.isActive = isActive;
          }

          if (password) {
            if (typeof password !== "string" || password.length < 6) {
              return NextResponse.json(
                { error: "Password must be at least 6 characters" },
                { status: 400 }
              );
            }
            updateData.passwordHash = hashPassword(password);
          }

          const updated = await tx.user.update({
            where: { id },
            data: updateData,
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
              isActive: true,
              updatedAt: true,
            },
          });

          return NextResponse.json({ success: true, staff: updated });
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 5000,
          timeout: 5000,
        }
      );
    };

    return await runWithTransactionRetry(executePatchTransaction);
  } catch (error: any) {
    console.error("PATCH /api/admin/staff/[id] error:", error);

    if (isRetryableDatabaseError(error)) {
      return NextResponse.json(
        { error: "Administrative operation conflict due to concurrent modification. Please retry." },
        { status: 409 }
      );
    }

    const errCode = error?.code || error?.meta?.code;
    const errMsg = String(error?.message || "");

    if (
      errCode === "P2024" || // Connection pool timeout
      errCode === "P2028" || // Transaction API error
      errCode === "P2034" || // Serialization conflict
      errMsg.includes("timed out") ||
      errMsg.includes("could not serialize") ||
      errMsg.includes("deadlock") ||
      errMsg.includes("connection") ||
      errMsg.includes("Connection")
    ) {
      return NextResponse.json(
        { error: "Database service temporarily busy. Please retry shortly." },
        { status: 503, headers: { "Retry-After": "1" } }
      );
    }

    return NextResponse.json(
      { error: "Failed to update staff member" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN"]);
    if (!authCheck.authorized) {
      return authCheck.response!;
    }

    const { id } = await params;

    // Safety: Admin cannot delete themselves
    if (authCheck.user?.id === id) {
      return NextResponse.json(
        { error: "Cannot disable or delete your own active administrator account" },
        { status: 400 }
      );
    }

    const executeDeleteTransaction = async () => {
      return await db.$transaction(
        async (tx) => {
          const existingUser = await tx.user.findUnique({
            where: { id },
          });

          if (!existingUser) {
            return NextResponse.json({ error: "Staff member not found" }, { status: 404 });
          }

          // Safety: Prevent deleting/disabling the last active ADMIN
          if (existingUser.role === "ADMIN" && existingUser.isActive) {
            const activeAdminCount = await tx.user.count({
              where: { role: "ADMIN", isActive: true },
            });
            if (activeAdminCount <= 1) {
              return NextResponse.json(
                { error: "Cannot disable or delete the last active administrator" },
                { status: 400 }
              );
            }
          }

          // Soft disable by setting isActive to false
          const disabled = await tx.user.update({
            where: { id },
            data: { isActive: false },
            select: { id: true, email: true, isActive: true },
          });

          return NextResponse.json({ success: true, disabled });
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 5000,
          timeout: 5000,
        }
      );
    };

    return await runWithTransactionRetry(executeDeleteTransaction);
  } catch (error: any) {
    console.error("DELETE /api/admin/staff/[id] error:", error);

    if (isRetryableDatabaseError(error)) {
      return NextResponse.json(
        { error: "Administrative operation conflict due to concurrent modification. Please retry." },
        { status: 409 }
      );
    }

    const errCode = error?.code || error?.meta?.code;
    const errMsg = String(error?.message || "");

    if (
      errCode === "P2024" || // Connection pool timeout
      errCode === "P2028" || // Transaction API error
      errCode === "P2034" || // Serialization conflict
      errMsg.includes("timed out") ||
      errMsg.includes("could not serialize") ||
      errMsg.includes("deadlock") ||
      errMsg.includes("connection") ||
      errMsg.includes("Connection")
    ) {
      return NextResponse.json(
        { error: "Database service temporarily busy. Please retry shortly." },
        { status: 503, headers: { "Retry-After": "1" } }
      );
    }

    return NextResponse.json(
      { error: "Failed to disable staff member" },
      { status: 500 }
    );
  }
}
