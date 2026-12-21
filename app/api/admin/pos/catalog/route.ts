import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { PosError, posResponse } from "@/lib/pos/operations";
import { batchExpiryCutoff } from "@/lib/pos/saleInventory";
import { authenticatePosClient } from "@/lib/pos/terminals";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return posResponse(async () => {
    const auth = await authenticatePosClient(request);
    if (!auth.authorized) return auth.response;

    const { searchParams } = request.nextUrl;
    const sinceRaw = searchParams.get("since")?.trim();
    const cursor = searchParams.get("cursor")?.trim() || null;
    const limitParam = parseInt(searchParams.get("limit") || "", 10);
    const limit = Number.isFinite(limitParam) ? Math.min(500, Math.max(1, limitParam)) : 200;
    const includeParties = searchParams.get("includeParties") === "1" || searchParams.get("includeParties") === "true";

    let since: Date | null = null;
    if (sinceRaw) {
      since = new Date(sinceRaw);
      if (Number.isNaN(since.getTime())) {
        throw new PosError(400, "Invalid since timestamp");
      }
    }

    const serverTime = new Date().toISOString();
    const expiryCutoff = batchExpiryCutoff();

    const rows = await db.product.findMany({
      where: {
        storeId: auth.storeId,
        isActive: true,
        ...(since ? { updatedAt: { gt: since } } : {}),
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: "asc" },
      take: limit + 1,
      select: {
        id: true,
        name: true,
        slug: true,
        brand: true,
        tags: true,
        price: true,
        mrp: true,
        wholesalePrice: true,
        wholesaleMinQtyMilli: true,
        stockMilli: true,
        qtyStepMilli: true,
        uom: true,
        isLoose: true,
        trackBatch: true,
        unit: true,
        emoji: true,
        imageUrl: true,
        barcode: true,
        itemCode: true,
        barcodeSymbology: true,
        isActive: true,
        categorySlug: true,
        sortOrder: true,
        updatedAt: true,
        barcodes: {
          select: {
            id: true,
            code: true,
            unitMultiplierMilli: true,
            priceOverride: true,
          },
        },
        batches: {
          where: {
            qtyMilli: { gt: 0 },
            OR: [{ expiryDate: null }, { expiryDate: { gte: expiryCutoff } }],
          },
          orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { id: "asc" }],
          select: {
            id: true,
            batchNo: true,
            mfgDate: true,
            expiryDate: true,
            mrp: true,
            qtyMilli: true,
          },
        },
      },
    });

    const hasMore = rows.length > limit;
    const products = rows.slice(0, limit);
    const nextCursor = hasMore ? products[products.length - 1].id : null;

    const tombstones =
      since && !cursor
        ? (
            await db.product.findMany({
              where: {
                storeId: auth.storeId,
                isActive: false,
                updatedAt: { gt: since },
              },
              select: { id: true },
              orderBy: { id: "asc" },
              take: 1000,
            })
          ).map((row) => row.id)
        : [];

    const parties =
      includeParties && !cursor
        ? await db.party.findMany({
            where: { type: "CUSTOMER" },
            select: {
              id: true,
              name: true,
              phone: true,
              creditLimit: true,
              balance: true,
            },
            orderBy: { name: "asc" },
            take: 2000,
          })
        : undefined;

    return NextResponse.json(
      {
        serverTime,
        products,
        tombstones,
        nextCursor,
        ...(parties !== undefined ? { parties } : {}),
      },
      {
        headers: {
          "Cache-Control": "no-store",
          Vary: "Accept-Encoding",
        },
      },
    );
  });
}
