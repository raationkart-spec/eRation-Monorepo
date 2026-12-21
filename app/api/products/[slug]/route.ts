import { publicProductOmit, withLegacyStockThreshold } from "@/lib/inventory/quantity";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await params;
    const product = await db.product.findUnique({
      where: { slug },
      include: { category: true },
      omit: publicProductOmit,
    });

    if (!product || !product.isActive) {
      return NextResponse.json(
        { error: "Product not found" },
        { status: 404 }
      );
    }

    // Fetch related products in same category
    const related = await db.product.findMany({
      where: {
        categorySlug: product.categorySlug,
        id: { not: product.id },
        isActive: true,
      },
      take: 6,
      omit: publicProductOmit,
    });

    return NextResponse.json({ product: withLegacyStockThreshold(product), related: related.map(withLegacyStockThreshold) });
  } catch (error) {
    console.error("GET /api/products/[slug] error:", error);
    return NextResponse.json(
      { error: "Failed to fetch product" },
      { status: 500 }
    );
  }
}
