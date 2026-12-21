import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { resolveRequester } from "@/lib/orders/access";

export interface StaffAuthResult {
  authorized: boolean;
  user?: {
    id: string;
    role: string;
    name?: string | null;
    email?: string | null;
  };
  response?: NextResponse;
}

/**
 * Authorizes ADMIN or MANAGER callers from either a web NextAuth session
 * (via assertAuthorizedRoles) or a mobile bearer token (via resolveRequester).
 * Role is always loaded from the database.
 */
export async function authorizeStockAuditStaff(
  request: NextRequest
): Promise<StaffAuthResult> {
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    try {
      const requester = await resolveRequester(request);
      if (!requester) {
        return {
          authorized: false,
          response: NextResponse.json(
            { error: "Authentication required" },
            { status: 401 }
          ),
        };
      }
      if (requester.role !== "ADMIN" && requester.role !== "MANAGER") {
        return {
          authorized: false,
          response: NextResponse.json(
            { error: "Forbidden: Access requires ADMIN or MANAGER role." },
            { status: 403 }
          ),
        };
      }
      return {
        authorized: true,
        user: {
          id: requester.id,
          role: requester.role,
        },
      };
    } catch (err) {
      console.error("authorizeStockAuditStaff bearer check error:", err);
      return {
        authorized: false,
        response: NextResponse.json(
          { error: "Authentication service temporarily unavailable" },
          { status: 503 }
        ),
      };
    }
  }

  return assertAuthorizedRoles(["ADMIN", "MANAGER"]);
}
