import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { receivePurchaseOrder } from "@/lib/purchasing/orders";
import { poReceiveBody } from "@/lib/purchasing/orderHttp";
import { purchaseError } from "@/lib/purchasing/http";

/** Creates (or returns the open) draft purchase pre-filled from the PO; posting it is the normal purchase flow. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const body = poReceiveBody.parse(await request.json().catch(() => ({})));
    const purchase = await receivePurchaseOrder(id, body);
    return NextResponse.json({ purchase }, { status: 201 });
  } catch (error) {
    return purchaseError(error);
  }
}
