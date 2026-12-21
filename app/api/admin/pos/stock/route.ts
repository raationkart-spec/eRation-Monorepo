import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { PosError, posResponse } from "@/lib/pos/operations";
import { authenticatePosClient } from "@/lib/pos/terminals";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return posResponse(async () => {
    const auth = await authenticatePosClient(request);
    if (!auth.authorized) return auth.response;

    const sinceRaw = request.nextUrl.searchParams.get("since")?.trim();
    let since = new Date(Date.now() - 15 * 60 * 1000);
    if (sinceRaw) {
      const parsed = new Date(sinceRaw);
      if (Number.isNaN(parsed.getTime())) {
        throw new PosError(400, "Invalid since timestamp");
      }
      since = parsed;
    }

    const serverTime = new Date().toISOString();
    const products = await db.product.findMany({
      where: {
        storeId: auth.storeId,
        isActive: true,
        updatedAt: { gt: since },
      },
      orderBy: { updatedAt: "asc" },
      take: 500,
      select: {
        id: true,
        stockMilli: true,
        updatedAt: true,
      },
    });

    return NextResponse.json(
      {
        serverTime,
        items: products.map((p) => ({
          productId: p.id,
          stockMilli: p.stockMilli,
          updatedAt: p.updatedAt,
        })),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  });
}
