import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveRequester } from "@/lib/orders/access";
import { MILLI_PER_UNIT, publicProductOmit, withLegacyStockThreshold } from "@/lib/inventory/quantity";
import { logger } from "@/lib/logger";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const { id } = await params;

    const list = await db.shoppingList.findFirst({
      where: { id, userId: requester.id },
      include: {
        items: {
          orderBy: { createdAt: "asc" },
          include: {
            product: { omit: publicProductOmit },
          },
        },
      },
    });
    if (!list) {
      return NextResponse.json({ error: "List not found" }, { status: 404 });
    }

    const added: Array<{
      product: ReturnType<typeof withLegacyStockThreshold>;
      qtyMilli: number;
      quantity: number;
      requestedQtyMilli: number;
      adjustedForStock: boolean;
    }> = [];
    const skipped: Array<{
      productId: string;
      name: string;
      reason: "OUT_OF_STOCK" | "INACTIVE";
    }> = [];

    for (const item of list.items) {
      const product = item.product;
      if (!product || !product.isActive) {
        skipped.push({
          productId: item.productId,
          name: product?.name ?? "Unavailable item",
          reason: "INACTIVE",
        });
        continue;
      }

      const stepMilli = product.isLoose ? product.qtyStepMilli || 250 : MILLI_PER_UNIT;
      if (product.stockMilli < stepMilli) {
        skipped.push({
          productId: product.id,
          name: product.name,
          reason: "OUT_OF_STOCK",
        });
        continue;
      }

      const maxByStock = Math.floor(product.stockMilli / stepMilli) * stepMilli;
      const cappedMilli = Math.min(item.qtyMilli, maxByStock);
      const finalQtyMilli = Math.max(stepMilli, Math.floor(cappedMilli / stepMilli) * stepMilli);

      added.push({
        product: withLegacyStockThreshold(product),
        qtyMilli: finalQtyMilli,
        quantity: finalQtyMilli / MILLI_PER_UNIT,
        requestedQtyMilli: item.qtyMilli,
        adjustedForStock: finalQtyMilli < item.qtyMilli,
      });
    }

    return NextResponse.json({
      listId: list.id,
      listName: list.name,
      added,
      skipped,
    });
  } catch (error) {
    logger.error({ err: error }, "POST /api/user/lists/[id]/to-cart error");
    return NextResponse.json({ error: "Failed to check list stock" }, { status: 500 });
  }
}
