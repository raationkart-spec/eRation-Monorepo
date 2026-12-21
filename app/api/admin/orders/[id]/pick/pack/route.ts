import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { packOrder } from "@/lib/fulfilment/pick";
import { fulfilmentError } from "@/lib/fulfilment/http";

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    return NextResponse.json({ order: await packOrder(id, authCheck.user!.id) });
  } catch (error) {
    return fulfilmentError(error);
  }
}
