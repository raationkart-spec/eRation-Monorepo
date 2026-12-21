import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { limitPublicCatalog } from "@/lib/publicRateLimit";

/**
 * Public list of coupons the store chose to advertise (Coupon.isPublic). Only what a shopper needs to
 * see is returned: no usage counters, limits or ids. Validating a specific code (POST /api/coupons/validate)
 * works for any active code, public or not.
 */
export async function GET() {
  const limited = await limitPublicCatalog();
  if (limited) return limited;
  try {
    const now = new Date();
    const coupons = await db.coupon.findMany({
      where: {
        isActive: true,
        isPublic: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: {
        code: true,
        description: true,
        discountType: true,
        discountValue: true,
        minOrderValue: true,
        maxDiscount: true,
        expiresAt: true,
        usageLimit: true,
        usedCount: true,
      },
      orderBy: { createdAt: "desc" },
    });

    const visible = coupons
      .filter((c) => c.usageLimit == null || c.usedCount < c.usageLimit)
      .map(({ usageLimit: _l, usedCount: _u, ...c }) => c);

    return NextResponse.json(visible, {
      headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" },
    });
  } catch (error) {
    console.error("GET /api/coupons error:", error);
    return NextResponse.json([], { status: 200 });
  }
}
