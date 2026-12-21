import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { resolveRequester } from "@/lib/orders/access";
import { publicProductOmit, withLegacyStockThreshold } from "@/lib/inventory/quantity";
import { logger } from "@/lib/logger";

const updateListSchema = z.object({
  name: z.string().trim().min(1, "List name is required").max(80, "List name too long").optional(),
  isDefault: z.boolean().optional(),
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

export async function GET(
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
          include: { product: { omit: publicProductOmit } },
        },
      },
    });
    if (!list) {
      return NextResponse.json({ error: "List not found" }, { status: 404 });
    }

    return NextResponse.json({ list: formatList(list) });
  } catch (error) {
    logger.error({ err: error }, "GET /api/user/lists/[id] error");
    return NextResponse.json({ error: "Failed to load list" }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const { id } = await params;

    const body = await request.json().catch(() => null);
    const parsed = updateListSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid update payload" },
        { status: 400 }
      );
    }

    const existing = await db.shoppingList.findFirst({
      where: { id, userId: requester.id },
      select: { id: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "List not found" }, { status: 404 });
    }

    const updated = await db.$transaction(async (tx) => {
      if (parsed.data.isDefault) {
        await tx.shoppingList.updateMany({
          where: { userId: requester.id, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }
      return tx.shoppingList.update({
        where: { id },
        data: {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.isDefault !== undefined ? { isDefault: parsed.data.isDefault } : {}),
        },
        include: {
          items: {
            orderBy: { createdAt: "asc" },
            include: { product: { omit: publicProductOmit } },
          },
        },
      });
    });

    return NextResponse.json({ list: formatList(updated) });
  } catch (error) {
    logger.error({ err: error }, "PATCH /api/user/lists/[id] error");
    return NextResponse.json({ error: "Failed to update list" }, { status: 500 });
  }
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

    const deleted = await db.shoppingList.deleteMany({
      where: { id, userId: requester.id },
    });
    if (deleted.count === 0) {
      return NextResponse.json({ error: "List not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error({ err: error }, "DELETE /api/user/lists/[id] error");
    return NextResponse.json({ error: "Failed to delete list" }, { status: 500 });
  }
}
