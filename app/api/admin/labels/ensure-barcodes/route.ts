import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { ensureProductBarcodes } from "@/lib/labels/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  productIds: z.array(z.string().min(1)).min(1).max(200),
});

export async function POST(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;

  try {
    const body = await request.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid payload", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const map = await ensureProductBarcodes(db, parsed.data.productIds);
    return NextResponse.json({
      items: Array.from(map.values()),
    });
  } catch (error) {
    console.error("POST /api/admin/labels/ensure-barcodes error:", error);
    return NextResponse.json(
      { error: "Failed to resolve/generate barcodes" },
      { status: 500 }
    );
  }
}
