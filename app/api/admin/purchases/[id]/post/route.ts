import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { postPurchase } from "@/lib/purchasing/service";
import { postBody, purchaseError } from "@/lib/purchasing/http";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const text = await request.text();
    const body = postBody.parse(text ? JSON.parse(text) : {});
    const { purchase, alreadyPosted } = await postPurchase(id, { ...body, actorId: authCheck.user!.id });

    // Items whose bill MRP differs from the current selling MRP, so the UI can offer a price update.
    const products = await db.product.findMany({
      where: { id: { in: purchase.items.map((i) => i.productId) } }, select: { id: true, name: true, mrp: true, price: true },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const mrpChanges = purchase.items
      .filter((i) => i.mrp && byId.get(i.productId) && i.mrp !== byId.get(i.productId)!.mrp)
      .map((i) => ({ productId: i.productId, name: byId.get(i.productId)!.name, oldMrp: byId.get(i.productId)!.mrp, newMrp: i.mrp!, price: byId.get(i.productId)!.price }));
    return NextResponse.json({ purchase, alreadyPosted, mrpChanges });
  } catch (error) {
    return purchaseError(error);
  }
}
