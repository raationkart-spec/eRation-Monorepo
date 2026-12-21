import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authorizeStockAuditStaff } from "@/lib/stock-audit/auth";
import { computeAuditLineVariance } from "@/lib/stock-audit/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authCheck = await authorizeStockAuditStaff(request);
  if (!authCheck.authorized) return authCheck.response!;

  try {
    const { id } = await context.params;
    const audit = await db.stockAudit.findUnique({
      where: { id },
      include: {
        createdBy: { select: { id: true, name: true, email: true } },
        appliedBy: { select: { id: true, name: true, email: true } },
        lines: {
          orderBy: { countedAt: "desc" },
          include: {
            product: {
              select: {
                id: true,
                name: true,
                itemCode: true,
                barcode: true,
                unit: true,
                uom: true,
                isLoose: true,
                qtyStepMilli: true,
                stockMilli: true,
                avgCost: true,
                costPrice: true,
                price: true,
                categorySlug: true,
              },
            },
            countedBy: { select: { id: true, name: true, email: true } },
          },
        },
      },
    });

    if (!audit) {
      return NextResponse.json(
        { error: "Stock audit not found" },
        { status: 404 }
      );
    }

    const enrichedLines = audit.lines.map((line) => {
      const unitCostPaise = line.product.avgCost ?? line.product.costPrice ?? 0;
      const variance = computeAuditLineVariance({
        systemQtyMilliAtCount: line.systemQtyMilliAtCount,
        countedQtyMilli: line.countedQtyMilli,
        avgCostPaise: unitCostPaise,
      });
      return {
        ...line,
        ...variance,
      };
    });

    // Review list sorted by |₹ variance| descending, then countedAt desc
    const reviewLines = [...enrichedLines].sort(
      (a, b) =>
        b.absVariancePaise - a.absVariancePaise ||
        Math.abs(b.deltaMilli) - Math.abs(a.deltaMilli)
    );

    const summary = enrichedLines.reduce(
      (acc, l) => {
        if (l.deltaMilli !== 0) acc.discrepancyCount += 1;
        if (l.variancePaise > 0) acc.gainPaise += l.variancePaise;
        if (l.variancePaise < 0) acc.lossPaise += Math.abs(l.variancePaise);
        acc.netVariancePaise += l.variancePaise;
        return acc;
      },
      {
        totalLines: enrichedLines.length,
        discrepancyCount: 0,
        gainPaise: 0,
        lossPaise: 0,
        netVariancePaise: 0,
      }
    );

    return NextResponse.json({
      audit: {
        ...audit,
        lines: enrichedLines,
        reviewLines,
        summary,
      },
    });
  } catch (error) {
    console.error("GET /api/admin/stock-audits/[id] error:", error);
    return NextResponse.json(
      { error: "Failed to load stock audit" },
      { status: 500 }
    );
  }
}
