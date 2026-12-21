import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { CATALOG_CACHE_HEADERS, cachedCatalogQuery } from "@/lib/catalogCache";

export async function GET() {
  try {
    const payload = await cachedCatalogQuery(["api-config"], async () => {
      let config = await db.storeConfig.findUnique({
        where: { id: "default" },
      });

      if (!config) {
        config = await db.storeConfig.create({
          data: { id: "default" },
        });
      }

      const pincodeRecords = await db.serviceablePincode.findMany();
      const pincodes = pincodeRecords.map((p) => p.pincode);

      return { config, pincodes };
    });

    const minAppVersion = process.env.MIN_APP_VERSION?.trim() || null;

    return NextResponse.json(
      { ...payload, minAppVersion },
      { headers: CATALOG_CACHE_HEADERS }
    );
  } catch (error) {
    console.error("GET /api/config error:", error);
    return NextResponse.json(
      { error: "Failed to fetch store configuration" },
      { status: 500 }
    );
  }
}
