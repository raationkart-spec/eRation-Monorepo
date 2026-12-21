import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { createPurchaseOrder } from "@/lib/purchasing/orders";
import { poBody } from "@/lib/purchasing/orderHttp";
import { purchaseError } from "@/lib/purchasing/http";

export async function GET(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const sp = request.nextUrl.searchParams;
    const status = sp.get("status");
    const rows = await db.purchaseOrder.findMany({
      where: status && ["DRAFT", "SENT", "PARTIAL", "RECEIVED", "CANCELLED"].includes(status) ? { status: status as never } : {},
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 200,
      include: { supplier: { select: { id: true, name: true } }, _count: { select: { items: true } } },
    });
    return NextResponse.json({ purchaseOrders: rows });
  } catch (error) {
    return purchaseError(error);
  }
}

export async function POST(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const body = poBody.parse(await request.json());
    return NextResponse.json({ purchaseOrder: await createPurchaseOrder(body) }, { status: 201 });
  } catch (error) {
    return purchaseError(error);
  }
}
