import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authorizeStockAuditStaff } from "@/lib/stock-audit/auth";
import { computeAuditLineVariance } from "@/lib/stock-audit/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const countSchema = z
  .object({
    barcode: z.string().trim().min(1).max(80).optional(),
    productId: z.string().trim().min(1).max(80).optional(),
    countedQtyMilli: z.number().int().min(0).max(100_000_000).optional(),
    incrementQtyMilli: z.number().int().min(1).max(100_000_000).optional(),
    mode: z.enum(["set", "add"]).optional(),
  })
  .refine((d) => Boolean(d.barcode || d.productId), {
    message: "Either barcode or productId is required",
  });

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authCheck = await authorizeStockAuditStaff(request);
  if (!authCheck.authorized) return authCheck.response!;

  try {
    const { id: auditId } = await context.params;
    const body = await request.json();
    const parsed = countSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid count payload", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { barcode, productId, countedQtyMilli, incrementQtyMilli, mode } =
      parsed.data;

    const result = await db.$transaction(async (tx) => {
      const audit = await tx.stockAudit.findUnique({
        where: { id: auditId },
        select: { id: true, status: true, scope: true, scopeValue: true },
      });

      if (!audit) {
        return { error: "Stock audit not found", status: 404 as const };
      }
      if (audit.status === "APPLIED" || audit.status === "CANCELLED") {
        return {
          error: `Cannot add counts to an audit with status ${audit.status}`,
          status: 400 as const,
        };
      }

      let resolvedProductId = productId ?? null;
      let packMultiplierMilli = 1000;

      if (!resolvedProductId && barcode) {
        const pb = await tx.productBarcode.findUnique({
          where: { code: barcode },
          select: { productId: true, unitMultiplierMilli: true },
        });
        if (pb) {
          resolvedProductId = pb.productId;
          packMultiplierMilli = pb.unitMultiplierMilli;
        } else {
          const direct = await tx.product.findFirst({
            where: {
              OR: [{ barcode }, { itemCode: barcode }],
            },
            select: { id: true },
          });
          if (direct) {
            resolvedProductId = direct.id;
          }
        }
      }

      if (!resolvedProductId) {
        return {
          error: barcode
            ? `No product found for barcode "${barcode}"`
            : "Product not found",
          status: 404 as const,
        };
      }

      const product = await tx.product.findUnique({
        where: { id: resolvedProductId },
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
          categorySlug: true,
        },
      });

      if (!product) {
        return { error: "Product not found", status: 404 as const };
      }

      if (
        audit.scope === "CATEGORY" &&
        audit.scopeValue &&
        product.categorySlug !== audit.scopeValue
      ) {
        return {
          error: `"${product.name}" belongs to category "${product.categorySlug}", outside audit scope "${audit.scopeValue}"`,
          status: 400 as const,
        };
      }

      const existingLine = await tx.stockAuditLine.findUnique({
        where: {
          auditId_productId: {
            auditId,
            productId: product.id,
          },
        },
      });

      const effectiveMode =
        mode ?? (countedQtyMilli !== undefined ? "set" : "add");

      let nextCountedQtyMilli: number;
      if (effectiveMode === "set") {
        if (countedQtyMilli === undefined) {
          return {
            error: "countedQtyMilli is required when mode is 'set'",
            status: 400 as const,
          };
        }
        nextCountedQtyMilli = countedQtyMilli;
      } else {
        const delta =
          incrementQtyMilli ?? countedQtyMilli ?? packMultiplierMilli;
        nextCountedQtyMilli = (existingLine?.countedQtyMilli ?? 0) + delta;
      }

      // Preserve the initial systemQtyMilliAtCount snapshot if the line already exists
      const systemQtyMilliAtCount =
        existingLine?.systemQtyMilliAtCount ?? product.stockMilli;

      const line = await tx.stockAuditLine.upsert({
        where: {
          auditId_productId: {
            auditId,
            productId: product.id,
          },
        },
        create: {
          auditId,
          productId: product.id,
          systemQtyMilliAtCount,
          countedQtyMilli: nextCountedQtyMilli,
          countedById: authCheck.user!.id,
          countedAt: new Date(),
        },
        update: {
          countedQtyMilli: nextCountedQtyMilli,
          countedById: authCheck.user!.id,
          countedAt: new Date(),
        },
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
            },
          },
          countedBy: { select: { id: true, name: true, email: true } },
        },
      });

      if (audit.status === "DRAFT") {
        await tx.stockAudit.update({
          where: { id: auditId },
          data: { status: "COUNTING" },
        });
      }

      const unitCostPaise =
        line.product.avgCost ?? line.product.costPrice ?? 0;
      const variance = computeAuditLineVariance({
        systemQtyMilliAtCount: line.systemQtyMilliAtCount,
        countedQtyMilli: line.countedQtyMilli,
        avgCostPaise: unitCostPaise,
      });

      return {
        line: {
          ...line,
          ...variance,
        },
        status: 200 as const,
      };
    });

    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status }
      );
    }

    return NextResponse.json({ line: result.line });
  } catch (error) {
    console.error("POST /api/admin/stock-audits/[id]/count error:", error);
    return NextResponse.json(
      { error: "Failed to record audit count" },
      { status: 500 }
    );
  }
}
