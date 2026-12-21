import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { assignRider } from "@/lib/fulfilment/rider";
import { assignBody, fulfilmentError } from "@/lib/fulfilment/http";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const body = assignBody.parse(await request.json());
    return NextResponse.json({ assignment: await assignRider(id, body.riderId, authCheck.user!.id, body.dispatch ?? false) });
  } catch (error) {
    return fulfilmentError(error);
  }
}
