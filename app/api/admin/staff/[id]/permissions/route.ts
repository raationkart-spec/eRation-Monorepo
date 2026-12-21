import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { normalizePermissionList } from "@/lib/auth/permissions";

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN"]);
  if (!authCheck.authorized) return authCheck.response!;

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const permissions = normalizePermissionList(body?.permissions);
  if (!permissions) {
    return NextResponse.json({ error: "permissions must be an array of known permissions (optionally prefixed with !)" }, { status: 400 });
  }

  const updated = await db.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { id }, select: { id: true, role: true, permissions: true } });
    if (!existing || existing.role === "CUSTOMER") return null;
    const user = await tx.user.update({ where: { id }, data: { permissions }, select: { id: true, permissions: true } });
    await tx.auditLog.create({
      data: {
        actorId: authCheck.user?.id ?? null,
        action: "staff.permissions.update",
        entity: "User",
        entityId: id,
        before: { permissions: existing.permissions },
        after: { permissions },
      },
    });
    return user;
  });
  if (!updated) return NextResponse.json({ error: "Staff member not found" }, { status: 404 });
  return NextResponse.json({ success: true, staff: updated });
}
