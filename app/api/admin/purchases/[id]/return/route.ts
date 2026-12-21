import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { postPurchaseReturn } from "@/lib/purchasing/service";
import { purchaseError, returnBody } from "@/lib/purchasing/http";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const body = returnBody.parse(await request.json());
    const purchaseReturn = await postPurchaseReturn({ ...body, purchaseId: id }, authCheck.user!.id);
    return NextResponse.json({ purchaseReturn }, { status: 201 });
  } catch (error) {
    return purchaseError(error);
  }
}
