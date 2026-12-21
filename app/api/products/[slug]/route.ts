import { limitPublicCatalog } from "@/lib/publicRateLimit";
import { publicProductOmit, withLegacyStockThreshold } from "@/lib/inventory/quantity";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { CATALOG_CACHE_HEADERS, cachedCatalogQuery } from "@/lib/catalogCache";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const limited = await limitPublicCatalog();
  if (limited) return limited;
  try {
    const { slug } = await params;
    const data = await cachedCatalogQuery(["api-product-slug", slug], async () => {
      const product = await db.product.findUnique({
        where: { slug },
        include: { category: true },
        omit: publicProductOmit,
      });

      if (!product || !product.isActive) {
        return null;
      }

      const related = await db.product.findMany({
        where: {
          categorySlug: product.categorySlug,
          id: { not: product.id },
          isActive: true,
        },
        take: 6,
        omit: publicProductOmit,
      });

      return {
        product: withLegacyStockThreshold(product),
        related: related.map(withLegacyStockThreshold),
      };
    });

    if (!data) {
      return NextResponse.json(
        { error: "Product not found" },
        { status: 404 }
      );
    }

    return NextResponse.json(data, { headers: CATALOG_CACHE_HEADERS });
  } catch (error) {
    console.error("GET /api/products/[slug] error:", error);
    return NextResponse.json(
      { error: "Failed to fetch product" },
      { status: 500 }
    );
  }
}
