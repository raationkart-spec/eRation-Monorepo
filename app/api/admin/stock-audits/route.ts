import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authorizeStockAuditStaff } from "@/lib/stock-audit/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createAuditSchema = z.object({
  title: z.string().trim().max(120).optional(),
  scope: z.enum(["ALL", "CATEGORY", "RACK"]).default("ALL"),
  scopeValue: z.string().trim().max(120).optional().nullable(),
  status: z.enum(["DRAFT", "COUNTING"]).default("COUNTING"),
});

export async function GET(request: NextRequest) {
  const authCheck = await authorizeStockAuditStaff(request);
  if (!authCheck.authorized) return authCheck.response!;

  try {
    const audits = await db.stockAudit.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
      include: {
        createdBy: { select: { id: true, name: true, email: true } },
        appliedBy: { select: { id: true, name: true, email: true } },
        _count: { select: { lines: true } },
      },
    });

    return NextResponse.json({ audits });
  } catch (error) {
    console.error("GET /api/admin/stock-audits error:", error);
    return NextResponse.json(
      { error: "Failed to load stock audits" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const authCheck = await authorizeStockAuditStaff(request);
  if (!authCheck.authorized) return authCheck.response!;

  try {
    const body = await request.json();
    const parsed = createAuditSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid audit payload", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { title, scope, scopeValue, status } = parsed.data;
    if ((scope === "CATEGORY" || scope === "RACK") && !scopeValue) {
      return NextResponse.json(
        { error: `scopeValue is required when scope is ${scope}` },
        { status: 400 }
      );
    }

    const audit = await db.stockAudit.create({
      data: {
        title: title || null,
        scope,
        scopeValue: scope === "ALL" ? null : scopeValue || null,
        status,
        createdById: authCheck.user!.id,
      },
      include: {
        createdBy: { select: { id: true, name: true, email: true } },
        _count: { select: { lines: true } },
      },
    });

    return NextResponse.json({ audit }, { status: 201 });
  } catch (error) {
    console.error("POST /api/admin/stock-audits error:", error);
    return NextResponse.json(
      { error: "Failed to create stock audit" },
      { status: 500 }
    );
  }
}
