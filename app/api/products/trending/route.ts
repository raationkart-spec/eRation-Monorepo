import { limitPublicCatalog } from "@/lib/publicRateLimit";
import { publicProductOmit, withLegacyStockThreshold } from "@/lib/inventory/quantity";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { CATALOG_CACHE_HEADERS, cachedCatalogQuery } from "@/lib/catalogCache";

export async function GET() {
  const limited = await limitPublicCatalog();
  if (limited) return limited;
  try {
    const products = await cachedCatalogQuery(["api-products-trending"], async () => {
      const grouped = await db.orderItem.groupBy({
        by: ["productId"],
        where: { productId: { not: null } },
        _sum: { qtyMilli: true },
        orderBy: { _sum: { qtyMilli: "desc" } },
        take: 12,
      });

      const ids = grouped
        .map((g) => g.productId)
        .filter((id): id is string => !!id);

      if (ids.length === 0) {
        return [];
      }

      const found = await db.product.findMany({
        where: { id: { in: ids }, isActive: true },
        omit: publicProductOmit,
      });

      const order = new Map(ids.map((id, i) => [id, i]));
      found.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

      return found.map(withLegacyStockThreshold);
    });

    return NextResponse.json({ products }, { headers: CATALOG_CACHE_HEADERS });
  } catch (error) {
    console.error("GET /api/products/trending error:", error);
    return NextResponse.json({ error: "Failed to fetch trending products" }, { status: 500 });
  }
}
