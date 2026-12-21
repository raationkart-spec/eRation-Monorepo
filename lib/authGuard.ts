import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Role } from "@/lib/types";

export interface AuthCheckResult {
  authorized: boolean;
  user?: {
    id: string;
    email?: string | null;
    name?: string | null;
    role: Role;
    permissions?: string[];
  };
  response?: NextResponse;
}

/**
 * Validates that the active session has one of the allowed roles.
 * Never trusts stale JWT claims alone: queries the database for the active user
 * to verify that `isActive` is true and that the current DB role satisfies `allowedRoles`.
 * Rejects unauthenticated/deactivated users with 401 and unauthorized roles with 403.
 */
export async function assertAuthorizedRoles(
  allowedRoles: Role[] = ["ADMIN", "MANAGER", "CASHIER"]
): Promise<AuthCheckResult> {
  const session = await auth();

  if (!session?.user?.id) {
    return {
      authorized: false,
      response: NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      ),
    };
  }

  // Mandatory server-side DB check: prevents deactivated or demoted users
  // from continuing to use valid, unexpired JWT tokens.
  try {
    const dbUser = await db.user.findUnique({
      where: { id: session.user.id },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        permissions: true,
      },
    });

    if (!dbUser || !dbUser.isActive) {
      return {
        authorized: false,
        response: NextResponse.json(
          { error: "Account is inactive or not found" },
          { status: 401 }
        ),
      };
    }

    const currentRole = dbUser.role as Role;

    if (!allowedRoles.includes(currentRole)) {
      return {
        authorized: false,
        response: NextResponse.json(
          {
            error: `Forbidden: Access requires one of [${allowedRoles.join(", ")}] roles.`,
          },
          { status: 403 }
        ),
      };
    }

    return {
      authorized: true,
      user: {
        id: dbUser.id,
        email: dbUser.email,
        name: dbUser.name,
        role: currentRole,
        permissions: dbUser.permissions,
      },
    };
  } catch (dbErr: any) {
    console.error("assertAuthorizedRoles database check error:", dbErr);
    return {
      authorized: false,
      response: NextResponse.json(
        { error: "Authentication service temporarily unavailable" },
        { status: 503 }
      ),
    };
  }
}
