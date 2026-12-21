import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { hashPassword } from "@/lib/auth/password";
import type { Role } from "@/lib/types";

const ALLOWED_STAFF_ROLES: Role[] = ["ADMIN", "MANAGER", "CASHIER", "RIDER"];

export async function GET(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN"]);
    if (!authCheck.authorized) {
      return authCheck.response!;
    }

    const staffMembers = await db.user.findMany({
      where: {
        role: { in: ALLOWED_STAFF_ROLES },
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        permissions: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ role: "asc" }, { createdAt: "desc" }],
    });

    return NextResponse.json({ staff: staffMembers });
  } catch (error: any) {
    console.error("GET /api/admin/staff error:", error);
    return NextResponse.json(
      { error: "Failed to fetch staff members" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN"]);
    if (!authCheck.authorized) {
      return authCheck.response!;
    }

    const body = await request.json().catch(() => ({}));
    const { name, email, password, role = "CASHIER" } = body;

    if (!email || typeof email !== "string" || !email.includes("@")) {
      return NextResponse.json({ error: "Valid email is required" }, { status: 400 });
    }

    if (!password || typeof password !== "string" || password.length < 6) {
      return NextResponse.json(
        { error: "Password must be at least 6 characters" },
        { status: 400 }
      );
    }

    const assignedRole = String(role).toUpperCase() as Role;
    if (!ALLOWED_STAFF_ROLES.includes(assignedRole)) {
      return NextResponse.json(
        { error: `Role must be one of: ${ALLOWED_STAFF_ROLES.join(", ")}` },
        { status: 400 }
      );
    }

    const cleanEmail = email.toLowerCase().trim();

    const existing = await db.user.findUnique({
      where: { email: cleanEmail },
    });

    if (existing) {
      return NextResponse.json(
        { error: `User with email "${cleanEmail}" already exists` },
        { status: 409 }
      );
    }

    const passwordHash = hashPassword(password);

    const newUser = await db.user.create({
      data: {
        email: cleanEmail,
        name: String(name || cleanEmail.split("@")[0]).trim(),
        role: assignedRole,
        passwordHash,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });

    return NextResponse.json({ success: true, staff: newUser }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/admin/staff error:", error);
    return NextResponse.json(
      { error: "Failed to provision staff member" },
      { status: 500 }
    );
  }
}
