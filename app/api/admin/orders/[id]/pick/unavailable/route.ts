import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { markUnavailable } from "@/lib/fulfilment/pick";
import { fulfilmentError, unavailableBody } from "@/lib/fulfilment/http";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const body = unavailableBody.parse(await request.json());
    return NextResponse.json(await markUnavailable(id, body.itemId, body.availableQtyMilli, authCheck.user!.id, body.note));
  } catch (error) {
    return fulfilmentError(error);
  }
}
