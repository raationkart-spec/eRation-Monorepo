import { limitPublicCatalog } from "@/lib/publicRateLimit";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { CATALOG_CACHE_HEADERS, cachedCatalogQuery } from "@/lib/catalogCache";

export async function GET() {
  const limited = await limitPublicCatalog();
  if (limited) return limited;
  try {
    const banners = await cachedCatalogQuery(["api-banners"], () =>
      db.banner.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: "asc" },
      })
    );

    return NextResponse.json({ banners }, { headers: CATALOG_CACHE_HEADERS });
  } catch (error) {
    console.error("GET /api/banners error:", error);
    return NextResponse.json(
      { error: "Failed to fetch banners" },
      { status: 500 }
    );
  }
}
