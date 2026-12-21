import { hasCronSecret } from "@/lib/cronAuth";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";


async function cleanExpiredKeys() {
  try {
    const now = new Date();
    const deleted = await db.idempotencyKey.deleteMany({
      where: { expiresAt: { lte: now } },
    });

    return NextResponse.json({
      success: true,
      deletedCount: deleted.count,
      cleanedAt: now.toISOString(),
    });
  } catch (error) {
    console.error("Idempotency cleanup failed:", error);
    return NextResponse.json(
      { error: "Failed to clean up expired idempotency keys" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  if (!hasCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return cleanExpiredKeys();
}

export async function POST(request: NextRequest) {
  if (!hasCronSecret(request)) {
    const authCheck = await assertAuthorizedRoles(["ADMIN"]);
    if (!authCheck.authorized) return authCheck.response!;
  }
  return cleanExpiredKeys();
}
