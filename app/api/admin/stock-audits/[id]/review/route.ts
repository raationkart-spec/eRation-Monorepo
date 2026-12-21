import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authorizeStockAuditStaff } from "@/lib/stock-audit/auth";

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
    const audit = await db.stockAudit.findUnique({
      where: { id },
      select: { id: true, status: true },
    });

    if (!audit) {
      return NextResponse.json(
        { error: "Stock audit not found" },
        { status: 404 }
      );
    }
    if (audit.status === "APPLIED" || audit.status === "CANCELLED") {
      return NextResponse.json(
        { error: `Cannot move ${audit.status} audit to REVIEW` },
        { status: 400 }
      );
    }

    const updated = await db.stockAudit.update({
      where: { id },
      data: { status: "REVIEW" },
    });

    return NextResponse.json({ audit: updated });
  } catch (error) {
    console.error("POST /api/admin/stock-audits/[id]/review error:", error);
    return NextResponse.json(
      { error: "Failed to move audit to review" },
      { status: 500 }
    );
  }
}
