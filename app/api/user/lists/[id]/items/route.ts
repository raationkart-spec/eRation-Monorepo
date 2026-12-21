import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { resolveRequester } from "@/lib/orders/access";
import { publicProductOmit, withLegacyStockThreshold } from "@/lib/inventory/quantity";
import { logger } from "@/lib/logger";

const upsertItemSchema = z.object({
  productId: z.string().trim().min(1, "Product ID is required").max(64),
  qtyMilli: z.number().int().positive("Quantity must be positive").max(100_000),
});

const removeItemSchema = z.object({
  productId: z.string().trim().min(1, "Product ID is required").max(64),
});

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
      select: { id: true },
    });
    if (!list) {
      return NextResponse.json({ error: "List not found" }, { status: 404 });
    }

    const body = await request.json().catch(() => null);
    const parsed = upsertItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid item payload" },
        { status: 400 }
      );
    }

    const product = await db.product.findUnique({
      where: { id: parsed.data.productId },
      select: { id: true, isActive: true },
    });
    if (!product || !product.isActive) {
      return NextResponse.json({ error: "Product not found or inactive" }, { status: 404 });
    }

    const item = await db.shoppingListItem.upsert({
      where: {
        listId_productId: { listId: id, productId: parsed.data.productId },
      },
      update: { qtyMilli: parsed.data.qtyMilli },
      create: {
        listId: id,
        productId: parsed.data.productId,
        qtyMilli: parsed.data.qtyMilli,
      },
      include: { product: { omit: publicProductOmit } },
    });

    return NextResponse.json({
      item: {
        ...item,
        product: item.product ? withLegacyStockThreshold(item.product) : null,
      },
    });
  } catch (error) {
    logger.error({ err: error }, "POST /api/user/lists/[id]/items error");
    return NextResponse.json({ error: "Failed to save list item" }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return POST(request, context);
}

export async function DELETE(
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
      select: { id: true },
    });
    if (!list) {
      return NextResponse.json({ error: "List not found" }, { status: 404 });
    }

    const productIdFromQuery = new URL(request.url).searchParams.get("productId")?.trim();
    const body = productIdFromQuery ? { productId: productIdFromQuery } : await request.json().catch(() => null);
    const parsed = removeItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Product ID is required" },
        { status: 400 }
      );
    }

    const deleted = await db.shoppingListItem.deleteMany({
      where: { listId: id, productId: parsed.data.productId },
    });
    if (deleted.count === 0) {
      return NextResponse.json({ error: "Item not found in list" }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error({ err: error }, "DELETE /api/user/lists/[id]/items error");
    return NextResponse.json({ error: "Failed to remove list item" }, { status: 500 });
  }
}
