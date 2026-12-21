import type { Prisma } from "@prisma/client";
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
  sortOrder: true,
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
      const pageSize = 500;
      const cursor = searchParams.get("cursor");
      const rows = await db.product.findMany({
        where: { isActive: true, ...(cursor && { id: { gt: cursor } }) },
        select: POS_PRODUCT_SELECT,
        orderBy: { id: "asc" },
        take: pageSize + 1,
      });
      const products = rows.slice(0, pageSize);
      return NextResponse.json({
        products,
        nextCursor: rows.length > pageSize ? products[pageSize - 1].id : null,
        syncedAt: new Date().toISOString(),
      });
    }

    const limit = Math.min(100, Math.max(1, (parseInt(searchParams.get("limit") || "", 10) || 60)));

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

    let whereClause: Prisma.ProductWhereInput = {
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
  } catch (error) {
    console.error("GET /api/admin/pos/products error:", error);
    return NextResponse.json(
      { error: "Failed to fetch POS catalog products" },
      { status: 500 }
    );
  }
}
