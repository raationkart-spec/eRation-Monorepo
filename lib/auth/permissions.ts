import type { Role } from "@prisma/client";

export interface PermissionUser {
  role: Role;
  permissions?: readonly string[];
}

const cashierDefaults = new Set([
  "pos.sale", "pos.return", "pos.shift", "pos.petty_payout", "pos.credit_sale",
]);

export function hasPermission(user: PermissionUser, permission: string): boolean {
  if (user.role === "ADMIN") return true;
  if (user.role === "CUSTOMER") return false;
  if (user.permissions?.includes(`!${permission}`)) return false;
  if (user.permissions?.includes(permission)) return true;
  if (user.role === "MANAGER") return !permission.startsWith("settings.");
  if (user.role === "CASHIER") return cashierDefaults.has(permission);
  // Any other role (e.g. RIDER) gets nothing by default; grant explicitly via permissions[].
  return false;
}

/** Permissions an ADMIN may grant (`perm`) or revoke (`!perm`) per staff member via User.permissions. */
export const KNOWN_PERMISSIONS = [
  "pos.sale", "pos.return", "pos.void", "pos.shift", "pos.discount", "pos.price_override",
  "pos.petty_payout", "pos.credit_sale", "pos.credit_override",
  "cashbook.expense", "inventory.adjust", "reports.profit",
] as const;

export type KnownPermission = (typeof KNOWN_PERMISSIONS)[number];

/** Keeps only known `perm` / `!perm` entries, de-duplicated, with a revoke winning over a grant. */
export function normalizePermissionList(input: unknown): string[] | null {
  if (!Array.isArray(input)) return null;
  const known = new Set<string>(KNOWN_PERMISSIONS);
  const revoked = new Set<string>();
  const granted = new Set<string>();
  for (const raw of input) {
    if (typeof raw !== "string") return null;
    const neg = raw.startsWith("!");
    const name = neg ? raw.slice(1) : raw;
    if (!known.has(name)) return null;
    (neg ? revoked : granted).add(name);
  }
  return [...[...granted].filter(p => !revoked.has(p)), ...[...revoked].map(p => `!${p}`)].sort();
}
