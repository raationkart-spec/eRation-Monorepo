import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { createDraft } from "@/lib/purchasing/service";
import { purchaseBody, purchaseError } from "@/lib/purchasing/http";

export async function GET(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const sp = request.nextUrl.searchParams;
    const limit = Math.min(Math.max(Number(sp.get("limit")) || 50, 1), 200);
    const cursor = sp.get("cursor");
    const where: Prisma.PurchaseWhereInput = {};
    const status = sp.get("status");
    if (status === "DRAFT" || status === "POSTED" || status === "CANCELLED") where.status = status;
    if (sp.get("supplierId")) where.supplierId = sp.get("supplierId")!;
    const q = sp.get("q")?.trim();
    if (q) where.OR = [
      { billNo: { contains: q, mode: "insensitive" } }, { docNumber: { contains: q, mode: "insensitive" } },
      { supplier: { name: { contains: q, mode: "insensitive" } } },
    ];
    const rows = await db.purchase.findMany({
      where, take: limit + 1, ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: { supplier: { select: { id: true, name: true } }, _count: { select: { items: true } } },
    });
    const hasMore = rows.length > limit;
    const purchases = hasMore ? rows.slice(0, limit) : rows;
    return NextResponse.json({ purchases, nextCursor: hasMore ? purchases[purchases.length - 1].id : null });
  } catch (error) {
    return purchaseError(error);
  }
}

export async function POST(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const body = purchaseBody.parse(await request.json());
    return NextResponse.json({ purchase: await createDraft(body) }, { status: 201 });
  } catch (error) {
    return purchaseError(error);
  }
}
