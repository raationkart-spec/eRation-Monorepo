import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { poWhatsappMessage, updatePurchaseOrder, whatsappUrl } from "@/lib/purchasing/orders";
import { poBody } from "@/lib/purchasing/orderHttp";
import { purchaseError } from "@/lib/purchasing/http";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const po = await db.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: { select: { id: true, name: true, phone: true } },
        items: { include: { product: { select: { id: true, name: true, unit: true, itemCode: true } } }, orderBy: { id: "asc" } },
        purchases: { select: { id: true, docNumber: true, status: true, billNo: true } },
      },
    });
    if (!po) return NextResponse.json({ error: "Purchase order not found" }, { status: 404 });
    const config = await db.storeConfig.findUnique({ where: { id: "default" }, select: { storeName: true } });
    const whatsapp = whatsappUrl(po.supplier.phone, poWhatsappMessage(po, config?.storeName ?? "Store"));
    return NextResponse.json({ purchaseOrder: po, whatsappUrl: po.supplier.phone ? whatsapp : null });
  } catch (error) {
    return purchaseError(error);
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const body = poBody.parse(await request.json());
    return NextResponse.json({ purchaseOrder: await updatePurchaseOrder(id, body) });
  } catch (error) {
    return purchaseError(error);
  }
}
