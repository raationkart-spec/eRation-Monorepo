import { withLegacyStock } from "@/lib/inventory/quantity";
import { withLegacyMovement } from "@/lib/inventory/ledger";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";

/**
 * GET /api/admin/inventory/movements
 * Returns recent StockMovement audit ledger rows with product & actor context.
 */
export async function GET(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;

    const { searchParams } = new URL(request.url);
    const productId = searchParams.get("productId")?.trim() || undefined;
    const type = searchParams.get("type")?.trim() || undefined;
    const q = searchParams.get("q")?.trim() || undefined;
    const limit = Math.min(200, Math.max(1, Number(searchParams.get("limit")) || 80));

    const where: any = {};
    if (productId) where.productId = productId;
    if (type && type !== "ALL") where.type = type;
    if (q) {
      where.OR = [
        { reason: { contains: q, mode: "insensitive" } },
        { product: { name: { contains: q, mode: "insensitive" } } },
        { product: { itemCode: { contains: q, mode: "insensitive" } } },
      ];
    }

    const movements = await db.stockMovement.findMany({
      where,
      include: {
        product: {
          select: {
            id: true,
            name: true,
            itemCode: true,
            unit: true,
            stockMilli: true,
          },
        },
        actor: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
    });

    return NextResponse.json({ movements: movements.map((movement) => ({
      ...withLegacyMovement(movement), product: withLegacyStock(movement.product),
    })) });
  } catch (error) {
    console.error("GET /api/admin/inventory/movements error:", error);
    return NextResponse.json(
      { error: "Failed to fetch stock movements" },
      { status: 500 }
    );
  }
}
