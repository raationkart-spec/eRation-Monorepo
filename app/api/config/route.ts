import { limitPublicCatalog } from "@/lib/publicRateLimit";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { CATALOG_CACHE_HEADERS, cachedCatalogQuery } from "@/lib/catalogCache";

// Public endpoint: expose storefront fields only. Never the POS/cash settings
// (petty-cash limits, discount caps, printer settings, invoice prefixes, ...).
const PUBLIC_CONFIG = {
  id: true, deliveryFee: true, freeDeliveryThreshold: true, minOrderValue: true, platformFee: true,
  storeName: true, isStoreOpen: true, legalName: true, address: true, phone: true,
  fssaiNumber: true, upiVpa: true, updatedAt: true,
} as const;

export async function GET() {
  const limited = await limitPublicCatalog();
  if (limited) return limited;
  try {
    const payload = await cachedCatalogQuery(["api-config"], async () => {
      let config = await db.storeConfig.findUnique({
        where: { id: "default" },
        select: PUBLIC_CONFIG,
      });

      if (!config) {
        await db.storeConfig.create({ data: { id: "default" } });
        config = await db.storeConfig.findUniqueOrThrow({ where: { id: "default" }, select: PUBLIC_CONFIG });
      }

      const pincodeRecords = await db.serviceablePincode.findMany();
      const pincodes = pincodeRecords.map((p) => p.pincode);

      return { config, pincodes };
    });

    // Force-update gate (P5-6): set MIN_APP_VERSION in Vercel to block older installs.
    const minAppVersion = process.env.MIN_APP_VERSION?.trim() || "0.0.0";
    const latestAppVersion = process.env.LATEST_APP_VERSION?.trim() || minAppVersion;

    return NextResponse.json(
      { ...payload, minAppVersion, latestAppVersion },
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
