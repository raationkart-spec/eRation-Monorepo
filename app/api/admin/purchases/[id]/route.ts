import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { updateDraft } from "@/lib/purchasing/service";
import { purchaseBody, purchaseError } from "@/lib/purchasing/http";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const purchase = await db.purchase.findUnique({
      where: { id },
      include: {
        supplier: { select: { id: true, name: true, phone: true } },
        items: { include: { product: { select: { id: true, name: true, itemCode: true, unit: true, mrp: true, price: true, trackBatch: true } } } },
        returns: { include: { items: true }, orderBy: { createdAt: "desc" } },
      },
    });
    if (!purchase) return NextResponse.json({ error: "Purchase not found" }, { status: 404 });
    return NextResponse.json({ purchase });
  } catch (error) {
    return purchaseError(error);
  }
}

export async function PUT(request: NextRequest, { params }: Ctx) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const body = purchaseBody.parse(await request.json());
    return NextResponse.json({ purchase: await updateDraft(id, body) });
  } catch (error) {
    return purchaseError(error);
  }
}
