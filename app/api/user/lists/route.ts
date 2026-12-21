import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { resolveRequester } from "@/lib/orders/access";
import { publicProductOmit, withLegacyStockThreshold } from "@/lib/inventory/quantity";
import { logger } from "@/lib/logger";

const createListSchema = z.object({
  name: z.string().trim().min(1, "List name is required").max(80, "List name too long").optional(),
  isDefault: z.boolean().optional(),
  orderId: z.string().trim().min(1).max(64).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().trim().min(1).max(64),
        qtyMilli: z.number().int().positive().max(100_000),
      })
    )
    .max(100)
    .optional(),
});

function formatList(list: any) {
  return {
    ...list,
    items: (list.items ?? []).map((item: any) => ({
      ...item,
      product: item.product ? withLegacyStockThreshold(item.product) : null,
    })),
  };
}

export async function GET(request: NextRequest) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const lists = await db.shoppingList.findMany({
      where: { userId: requester.id },
      include: {
        items: {
          orderBy: { createdAt: "asc" },
          include: {
            product: { omit: publicProductOmit },
          },
        },
      },
      orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
    });

    return NextResponse.json({ lists: lists.map(formatList) });
  } catch (error) {
    logger.error({ err: error }, "GET /api/user/lists error");
    return NextResponse.json({ error: "Failed to load saved lists" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const parsed = createListSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid list payload" },
        { status: 400 }
      );
    }

    const { orderId, isDefault } = parsed.data;
    let listName = parsed.data.name;
    let itemsToCreate: { productId: string; qtyMilli: number }[] = [];

    if (orderId) {
      const order = await db.order.findFirst({
        where: { id: orderId, userId: requester.id },
        include: { items: true },
      });
      if (!order) {
        return NextResponse.json({ error: "Order not found" }, { status: 404 });
      }
      if (!listName) {
        listName = `Order #${order.orderNumber}`;
      }
      const deduped = new Map<string, number>();
      for (const item of order.items) {
        if (!item.productId) continue;
        deduped.set(item.productId, (deduped.get(item.productId) ?? 0) + item.qtyMilli);
      }
      itemsToCreate = Array.from(deduped.entries()).map(([productId, qtyMilli]) => ({
        productId,
        qtyMilli: Math.min(100_000, Math.max(1, qtyMilli)),
      }));
    } else if (parsed.data.items && parsed.data.items.length > 0) {
      const deduped = new Map<string, number>();
      for (const item of parsed.data.items) {
        deduped.set(item.productId, (deduped.get(item.productId) ?? 0) + item.qtyMilli);
      }
      itemsToCreate = Array.from(deduped.entries()).map(([productId, qtyMilli]) => ({
        productId,
        qtyMilli: Math.min(100_000, qtyMilli),
      }));
    }

    if (!listName) {
      return NextResponse.json({ error: "List name is required" }, { status: 400 });
    }

    if (itemsToCreate.length > 0) {
      const validProducts = await db.product.findMany({
        where: { id: { in: itemsToCreate.map((i) => i.productId) } },
        select: { id: true },
      });
      const validIds = new Set(validProducts.map((p) => p.id));
      itemsToCreate = itemsToCreate.filter((i) => validIds.has(i.productId));
    }

    const created = await db.$transaction(async (tx) => {
      if (isDefault) {
        await tx.shoppingList.updateMany({
          where: { userId: requester.id, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.shoppingList.create({
        data: {
          userId: requester.id,
          name: listName!,
          isDefault: Boolean(isDefault),
          items: itemsToCreate.length > 0 ? { create: itemsToCreate } : undefined,
        },
        include: {
          items: {
            orderBy: { createdAt: "asc" },
            include: {
              product: { omit: publicProductOmit },
            },
          },
        },
      });
    });

    return NextResponse.json({ list: formatList(created) }, { status: 201 });
  } catch (error) {
    logger.error({ err: error }, "POST /api/user/lists error");
    return NextResponse.json({ error: "Failed to create saved list" }, { status: 500 });
  }
}
