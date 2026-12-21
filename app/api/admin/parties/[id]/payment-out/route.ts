import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { recordPayment } from "@/lib/parties/service";
import { paymentBody, partyError } from "@/lib/parties/http";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const body = paymentBody.parse(await request.json());
    const { entry, replayed } = await recordPayment("OUT", { ...body, partyId: id, actorId: authCheck.user!.id });
    return NextResponse.json({ entry, replayed }, { status: replayed ? 200 : 201 });
  } catch (error) {
    return partyError(error);
  }
}
