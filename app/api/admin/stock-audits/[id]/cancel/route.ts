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
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;

    const result = await db.$transaction(async (tx) => {
      const audit = await tx.stockAudit.findUnique({
        where: { id },
        select: { id: true, status: true },
      });

      if (!audit) {
        return { error: "Stock audit not found", status: 404 as const };
      }
      if (audit.status === "APPLIED") {
        return {
          error: "Cannot cancel an already applied stock audit",
          status: 400 as const,
        };
      }
      if (audit.status === "CANCELLED") {
        return { audit, alreadyCancelled: true, status: 200 as const };
      }

      const updated = await tx.stockAudit.update({
        where: { id },
        data: { status: "CANCELLED" },
      });

      await tx.auditLog.create({
        data: {
          actorId: authCheck.user!.id,
          action: "STOCK_AUDIT_CANCELLED",
          entity: "StockAudit",
          entityId: id,
          before: { status: audit.status },
          after: { status: "CANCELLED" },
          ip,
        },
      });

      return { audit: updated, alreadyCancelled: false, status: 200 as const };
    });

    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status }
      );
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("POST /api/admin/stock-audits/[id]/cancel error:", error);
    return NextResponse.json(
      { error: "Failed to cancel stock audit" },
      { status: 500 }
    );
  }
}
