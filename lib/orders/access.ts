import crypto from "crypto";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { verifyMobileToken } from "@/lib/auth/mobileToken";

export interface Requester {
  id: string;
  /** Role loaded from the database — never from the token/session claim. */
  role: string;
  isStaff: boolean;
}

/**
 * Resolves the authenticated caller (NextAuth session or mobile bearer) and
 * loads the user from the DB. The role in the token/session is ignored.
 * Returns null when unauthenticated, unknown or deactivated.
 */
export async function resolveRequester(request: NextRequest): Promise<Requester | null> {
  const session = await auth();
  const mobile = verifyMobileToken(request.headers.get("authorization"));
  const userId = session?.user?.id || mobile?.sub || null;
  if (!userId) return null;

  const dbUser = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, isActive: true },
  });
  if (!dbUser || dbUser.isActive === false) return null;

  const role = String(dbUser.role);
  return { id: dbUser.id, role, isStaff: role === "ADMIN" || role === "MANAGER" };
}

export function generateOrderAccessToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function readOrderAccessToken(request: NextRequest): string | null {
  const header = request.headers.get("x-order-access-token");
  if (header) return header.trim();
  const q = new URL(request.url).searchParams.get("accessToken");
  return q ? q.trim() : null;
}

export function accessTokenMatches(stored: string | null | undefined, provided: string | null): boolean {
  if (!stored || !provided) return false;
  const a = Buffer.from(stored);
  const b = Buffer.from(provided);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Owner / staff / guest-token check for a single order. */
export function canAccessOrder(
  order: { userId: string | null; accessToken?: string | null },
  requester: Requester | null,
  providedToken: string | null
): boolean {
  if (requester?.isStaff) return true;
  if (requester && order.userId && order.userId === requester.id) return true;
  if (!order.userId && accessTokenMatches(order.accessToken, providedToken)) return true;
  return false;
}
