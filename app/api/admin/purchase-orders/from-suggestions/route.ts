import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { createPurchaseOrdersFromGroups } from "@/lib/purchasing/orders";
import { fromSuggestionsBody } from "@/lib/purchasing/orderHttp";
import { purchaseError } from "@/lib/purchasing/http";

export async function POST(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const body = fromSuggestionsBody.parse(await request.json());
    return NextResponse.json({ purchaseOrders: await createPurchaseOrdersFromGroups(body.groups) }, { status: 201 });
  } catch (error) {
    return purchaseError(error);
  }
}
