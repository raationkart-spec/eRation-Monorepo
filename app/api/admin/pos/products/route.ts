import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";

export async function GET(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER", "CASHIER"]);
    if (!authCheck.authorized) {
      return authCheck.response!;
    }

    const { searchParams } = new URL(request.url);
    const query = searchParams.get("q")?.trim();
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "60", 10)));

    let whereClause: any = {
      isActive: true,
    };

    if (query) {
      whereClause = {
        isActive: true,
        OR: [
          { name: { contains: query, mode: "insensitive" } },
          { barcode: { contains: query } },
          { itemCode: { contains: query, mode: "insensitive" } },
          { slug: { contains: query.toLowerCase() } },
          { brand: { contains: query, mode: "insensitive" } },
        ],
      };
    }

    const products = await db.product.findMany({
      where: whereClause,
      select: {
        id: true,
        name: true,
        slug: true,
        price: true,
        mrp: true,
        stockQty: true,
        unit: true,
        emoji: true,
        imageUrl: true,
        barcode: true,
        itemCode: true,
        barcodeSymbology: true,
        isActive: true,
        categorySlug: true,
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      take: limit,
    });

    return NextResponse.json({ products });
  } catch (error: any) {
    console.error("GET /api/admin/pos/products error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to fetch POS catalog products" },
      { status: 500 }
    );
  }
}
