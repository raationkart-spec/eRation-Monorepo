import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authorizeStockAuditStaff } from "@/lib/stock-audit/auth";
import { applyStockAudit, StockAuditError } from "@/lib/stock-audit/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authCheck = await authorizeStockAuditStaff(request);
  if (!authCheck.authorized) return authCheck.response!;

  try {
    const { id } = await context.params;
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;

    const result = await db.$transaction((tx) =>
      applyStockAudit(tx, {
        auditId: id,
        actorId: authCheck.user!.id,
        ip,
      })
    );

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof StockAuditError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    console.error("POST /api/admin/stock-audits/[id]/apply error:", error);
    return NextResponse.json(
      { error: "Failed to apply stock audit" },
      { status: 500 }
    );
  }
}
