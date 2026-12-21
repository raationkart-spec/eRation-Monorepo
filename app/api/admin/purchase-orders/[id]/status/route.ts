import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { setPurchaseOrderStatus } from "@/lib/purchasing/orders";
import { poStatusBody } from "@/lib/purchasing/orderHttp";
import { purchaseError } from "@/lib/purchasing/http";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const { status } = poStatusBody.parse(await request.json());
    return NextResponse.json({ purchaseOrder: await setPurchaseOrderStatus(id, status) });
  } catch (error) {
    return purchaseError(error);
  }
}
