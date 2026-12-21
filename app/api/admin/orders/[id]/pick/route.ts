import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { getPickList } from "@/lib/fulfilment/pick";
import { fulfilmentError } from "@/lib/fulfilment/http";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    return NextResponse.json(await getPickList(id));
  } catch (error) {
    return fulfilmentError(error);
  }
}
