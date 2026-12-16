import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";

const POS_PRODUCT_SELECT = {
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
} as const;

export async function GET(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER", "CASHIER"]);
    if (!authCheck.authorized) {
      return authCheck.response!;
    }

    const { searchParams } = new URL(request.url);
    const query = searchParams.get("q")?.trim();
    const fetchAll = searchParams.get("all") === "true";

    // Full lightweight catalog snapshot for Electron/POS local cache (eliminates per-scan API calls)
    if (fetchAll && !query) {
      const products = await db.product.findMany({
        where: { isActive: true },
        select: POS_PRODUCT_SELECT,
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        take: 2000,
      });
      return NextResponse.json({ products, syncedAt: new Date().toISOString() });
    }

    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "60", 10)));

    // Fast indexed exact-match path for USB barcode / itemCode scans (<20ms via @@index([barcode]) / @unique itemCode)
    if (query) {
      const exactMatches = await db.product.findMany({
        where: {
          isActive: true,
          OR: [{ barcode: query }, { itemCode: query }],
        },
        select: POS_PRODUCT_SELECT,
        take: 5,
      });

      if (exactMatches.length > 0) {
        return NextResponse.json({ products: exactMatches, exact: true });
      }
    }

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
      select: POS_PRODUCT_SELECT,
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
