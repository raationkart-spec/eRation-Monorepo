import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { OpeningError, postOpeningStock } from "@/lib/inventory/opening";

const body = z.object({
  items: z.array(z.object({
    productId: z.string().min(1),
    qtyMilli: z.number().int().min(0).max(2_147_483_647),
    cost: z.number().int().min(0).max(2_147_483_647),
    batchNo: z.string().trim().max(60).nullish(),
    expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
    mrp: z.number().int().min(0).nullish(),
  })).min(1).max(2000),
});

/** Items eligible for opening stock (no OPENING movement yet), with current stock/cost. */
export async function GET(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  const q = request.nextUrl.searchParams.get("q")?.trim();
  const products = await db.product.findMany({
    where: {
      isActive: true, stockMovements: { none: { type: "OPENING" } },
      ...(q && { OR: [{ name: { contains: q, mode: "insensitive" } }, { itemCode: { contains: q } }, { barcode: { contains: q } }] }),
    },
    orderBy: { name: "asc" }, take: 500,
    select: { id: true, name: true, itemCode: true, unit: true, uom: true, isLoose: true, stockMilli: true, costPrice: true, avgCost: true, trackBatch: true },
  });
  return NextResponse.json({ products });
}

export async function POST(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const parsed = body.parse(await request.json());
    return NextResponse.json(await postOpeningStock(parsed.items, authCheck.user!.id), { status: 201 });
  } catch (error) {
    if (error instanceof OpeningError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof z.ZodError) return NextResponse.json({ error: error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    console.error("opening stock error:", error);
    return NextResponse.json({ error: "Failed to post opening stock" }, { status: 500 });
  }
}
