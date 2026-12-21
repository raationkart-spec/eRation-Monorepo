import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { getExpiryBuckets } from "@/lib/expiry/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;

  try {
    const buckets = await getExpiryBuckets(db);
    return NextResponse.json({ buckets });
  } catch (error) {
    console.error("GET /api/admin/expiry error:", error);
    return NextResponse.json(
      { error: "Failed to load expiry buckets" },
      { status: 500 }
    );
  }
}
