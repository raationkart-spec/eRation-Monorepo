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
  return user.role === "MANAGER" ? !permission.startsWith("settings.") : cashierDefaults.has(permission);
}
