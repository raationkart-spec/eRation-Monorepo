import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { recordRiderDeposit } from "@/lib/fulfilment/rider";
import { depositBody, fulfilmentError } from "@/lib/fulfilment/http";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER", "CASHIER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const body = depositBody.parse(await request.json());
    return NextResponse.json(await recordRiderDeposit(id, body.amount, authCheck.user!.id, body.shiftId), { status: 201 });
  } catch (error) {
    return fulfilmentError(error);
  }
}
