import { MILLI_PER_UNIT, publicProductOmit, withLegacyStockThreshold } from "@/lib/inventory/quantity";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const category = searchParams.get("category");
    const search = searchParams.get("search");
    const sort = searchParams.get("sort");
    const featured = searchParams.get("featured");
    const inStock = searchParams.get("inStock");

    const where: any = {
      isActive: true,
    };

    if (category) {
      where.categorySlug = category;
    }

    if (featured === "true") {
      where.isFeatured = true;
    }

    if (inStock === "true") {
      where.AND = { OR: [
        { isLoose: false, stockMilli: { gte: MILLI_PER_UNIT } },
        { isLoose: true, stockMilli: { gte: db.product.fields.qtyStepMilli } },
      ] };
    }

    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { brand: { contains: search, mode: "insensitive" } },
        { tags: { hasSome: [search.toLowerCase()] } },
      ];
    }

    let orderBy: any = { sortOrder: "asc" };
    if (sort === "price_asc") orderBy = { price: "asc" };
    if (sort === "price_desc") orderBy = { price: "desc" };
    if (sort === "newest") orderBy = { createdAt: "desc" };

    const products = await db.product.findMany({
      where,
      orderBy,
      omit: publicProductOmit,
    });

    return NextResponse.json({ products: products.map(withLegacyStockThreshold) });
  } catch (error) {
    console.error("GET /api/products error:", error);
    return NextResponse.json(
      { error: "Failed to fetch products" },
      { status: 500 }
    );
  }
}
