import { limitPublicCatalog } from "@/lib/publicRateLimit";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAvailableDeliverySlots } from "@/lib/deliverySlots";
import { logger } from "@/lib/logger";

export async function GET() {
  const limited = await limitPublicCatalog();
  if (limited) return limited;
  try {
    const slots = await getAvailableDeliverySlots(db, 3);
    return NextResponse.json({ slots });
  } catch (error) {
    logger.error({ err: error }, "GET /api/delivery-slots error");
    return NextResponse.json({ error: "Failed to load delivery slots" }, { status: 500 });
  }
}
