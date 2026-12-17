import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { verifyMobileToken } from "@/lib/auth/mobileToken";
import { db } from "@/lib/db";

export async function PATCH(request: NextRequest) {
  try {
    const mobilePayload = verifyMobileToken(request.headers.get("authorization"));
    const session = mobilePayload ? null : await auth();
    const userId = mobilePayload?.sub || session?.user?.id;

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const rawName = typeof body?.name === "string" ? body.name.trim() : "";

    if (rawName.length < 2 || rawName.length > 60) {
      return NextResponse.json(
        { error: "Name must be between 2 and 60 characters" },
        { status: 400 }
      );
    }

    const updated = await db.user.update({
      where: { id: userId },
      data: { name: rawName },
      select: { id: true, name: true, email: true, phone: true },
    });

    return NextResponse.json({ success: true, user: updated });
  } catch (error) {
    console.error("PATCH /api/user/profile error:", error);
    return NextResponse.json(
      { error: "Failed to update profile" },
      { status: 500 }
    );
  }
}
