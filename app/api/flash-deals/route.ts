import { limitPublicCatalog } from "@/lib/publicRateLimit";
import { publicProductOmit, withLegacyStockThreshold } from "@/lib/inventory/quantity";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { CATALOG_CACHE_HEADERS } from "@/lib/catalogCache";

export async function GET() {
  const limited = await limitPublicCatalog();
  if (limited) return limited;
  try {
    const now = new Date();
    const deals = await db.flashDeal.findMany({
      where: {
        isActive: true,
        startsAt: { lte: now },
        endsAt: { gt: now },
        product: { isActive: true },
      },
      include: { product: { omit: publicProductOmit } },
      orderBy: { endsAt: "asc" },
    });

    return NextResponse.json(
      { deals: deals.map((deal) => ({ ...deal, product: withLegacyStockThreshold(deal.product) })) },
      { headers: CATALOG_CACHE_HEADERS }
    );
  } catch (error) {
    console.error("GET /api/flash-deals error:", error);
    return NextResponse.json({ error: "Failed to fetch flash deals" }, { status: 500 });
  }
}
