import { withLegacyStock } from "@/lib/inventory/quantity";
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
  stockMilli: true,
  qtyStepMilli: true,
  uom: true,
  isLoose: true,
  trackBatch: true,
  barcodes: { select: { id: true, code: true, unitMultiplierMilli: true, priceOverride: true } },
  unit: true,
  emoji: true,
  imageUrl: true,
  barcode: true,
  itemCode: true,
  barcodeSymbology: true,
  isActive: true,
  categorySlug: true,
  category: { select: { name: true } },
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
    const storeId = searchParams.get("storeId");
    const scope = storeId ? { storeId } : {};
    const fetchAll = searchParams.get("all") === "true";

    // Full lightweight catalog snapshot for Electron/POS local cache (eliminates per-scan API calls)
    if (fetchAll && !query) {
      const pageSize = 500;
      const cursor = searchParams.get("cursor");
      const rows = await db.product.findMany({
        where: { ...scope, isActive: true, ...(cursor && { id: { gt: cursor } }) },
        select: POS_PRODUCT_SELECT,
        orderBy: { id: "asc" },
        take: pageSize + 1,
      });
      const products = rows.slice(0, pageSize).map(withLegacyStock);
      return NextResponse.json({
        products,
        nextCursor: rows.length > pageSize ? products[pageSize - 1].id : null,
        syncedAt: new Date().toISOString(),
      });
    }

    const limit = Math.min(100, Math.max(1, (parseInt(searchParams.get("limit") || "", 10) || 60)));

    // Fast indexed exact-match path for USB barcode and item code scans.
    if (query) {
      const match = await db.product.findFirst({
        where: { ...scope, isActive: true, barcodes: { some: { code: query } } },
        select: POS_PRODUCT_SELECT,
      }) ?? await db.product.findUnique({
        where: { ...scope, itemCode: query, isActive: true },
        select: POS_PRODUCT_SELECT,
      });

      if (match) {
        return NextResponse.json({ products: [withLegacyStock(match)], exact: true });
      }
    }

    let whereClause: Prisma.ProductWhereInput = {
      ...scope, isActive: true,
    };

    if (query) {
      whereClause = {
        ...scope, isActive: true,
        OR: [
          { name: { contains: query, mode: "insensitive" } },
          { barcodes: { some: { code: { contains: query } } } },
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

    return NextResponse.json({ products: products.map(withLegacyStock) });
  } catch (error) {
    console.error("GET /api/admin/pos/products error:", error);
    return NextResponse.json(
      { error: "Failed to fetch POS catalog products" },
      { status: 500 }
    );
  }
}
