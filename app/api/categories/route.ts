import { limitPublicCatalog } from "@/lib/publicRateLimit";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { CATALOG_CACHE_HEADERS, cachedCatalogQuery } from "@/lib/catalogCache";

export async function GET() {
  const limited = await limitPublicCatalog();
  if (limited) return limited;
  try {
    const categories = await cachedCatalogQuery(["api-categories"], () =>
      db.category.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: "asc" },
      })
    );

    return NextResponse.json({ categories }, { headers: CATALOG_CACHE_HEADERS });
  } catch (error) {
    console.error("GET /api/categories error:", error);
    return NextResponse.json(
      { error: "Failed to fetch categories" },
      { status: 500 }
    );
  }
}
