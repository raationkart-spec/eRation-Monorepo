import { db } from "../db";
import type { Role } from "@prisma/client";

export interface SessionUser {
  id?: string;
  name?: string | null;
  email?: string | null;
  image?: string | null;
  role?: Role;
  isActive?: boolean;
}

export interface TokenObject {
  id?: string;
  role?: Role;
  [key: string]: any;
}

export interface SessionObject {
  user?: SessionUser;
  [key: string]: any;
}

/**
 * Synchronizes session user state with the live PostgreSQL database record.
 *
 * SECURITY INVARIANTS:
 * 1. If database user is active (`isActive === true`), session role is updated to current DB role.
 * 2. If database user is deactivated (`isActive === false`), session role is DOWNGRADED to "CUSTOMER"
 *    and marked `isActive = false`. Never retains a stale privileged role in client session.
 * 3. If database user no longer exists (deleted), session role is DOWNGRADED to "CUSTOMER"
 *    and marked `isActive = false`.
 * 4. On transient database error, fails closed: DOWNGRADES to "CUSTOMER" and marks `isActive = false`,
 *    preventing display or presentation of stale administrative capabilities.
 */
export async function syncSessionUser<T extends Record<string, any>>(
  session: T,
  token: TokenObject,
  queryUser: (id: string) => Promise<{ role: Role; isActive: boolean } | null> = async (id) => {
    return await db.user.findUnique({
      where: { id },
      select: { role: true, isActive: true },
    });
  }
): Promise<T> {
  if (session?.user && token?.id) {
    (session.user as any).id = token.id as string;
    try {
      const freshUser = await queryUser(token.id as string);

      if (freshUser && freshUser.isActive) {
        (session.user as any).role = freshUser.role;
        (session.user as any).isActive = true;
      } else {
        // Deactivated or deleted user: downgrade/clear role immediately
        (session.user as any).role = "CUSTOMER";
        (session.user as any).isActive = false;
      }
    } catch {
      // Transient DB error: fail closed, avoid presenting stale admin UI
      (session.user as any).role = "CUSTOMER";
      (session.user as any).isActive = false;
    }
  }
  return session;
}
