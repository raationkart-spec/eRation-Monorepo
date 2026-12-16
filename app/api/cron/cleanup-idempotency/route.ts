import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";

/**
 * POST /api/cron/cleanup-idempotency
 * Deletes expired IdempotencyKey rows so high-volume stores (10k+ tx/day)
 * keep the idempotency table lean without unbounded storage growth.
 * Authorized via Bearer CRON_SECRET or authenticated ADMIN session.
 */
export async function POST(request: NextRequest) {
  try {
    const cronSecret = process.env.CRON_SECRET;
    const authHeader = request.headers.get("authorization");
    const isCronAuthorized =
      Boolean(cronSecret) && authHeader === `Bearer ${cronSecret}`;

    if (!isCronAuthorized) {
      const authCheck = await assertAuthorizedRoles(["ADMIN"]);
      if (!authCheck.authorized) return authCheck.response!;
    }

    const now = new Date();
    const deleted = await db.idempotencyKey.deleteMany({
      where: {
        expiresAt: { lt: now },
      },
    });

    return NextResponse.json({
      success: true,
      deletedCount: deleted.count,
      cleanedAt: now.toISOString(),
    });
  } catch (error) {
    console.error("POST /api/cron/cleanup-idempotency error:", error);
    return NextResponse.json(
      { error: "Failed to clean up expired idempotency keys" },
      { status: 500 }
    );
  }
}
