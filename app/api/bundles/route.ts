import { limitPublicCatalog } from "@/lib/publicRateLimit";
import { publicProductOmit, withLegacyStockThreshold } from "@/lib/inventory/quantity";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { CATALOG_CACHE_HEADERS } from "@/lib/catalogCache";

export async function GET() {
  const limited = await limitPublicCatalog();
  if (limited) return limited;
  try {
    const bundles = await db.bundle.findMany({
      where: { isActive: true },
      include: { items: { include: { product: { omit: publicProductOmit } } } },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json(
      {
        bundles: bundles.map((bundle) => ({
          ...bundle,
          items: bundle.items.map((item) => ({
            ...item,
            product: withLegacyStockThreshold(item.product),
          })),
        })),
      },
      { headers: CATALOG_CACHE_HEADERS }
    );
  } catch (error) {
    console.error("GET /api/bundles error:", error);
    return NextResponse.json({ error: "Failed to fetch bundles" }, { status: 500 });
  }
}
