import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { scanPick } from "@/lib/fulfilment/pick";
import { fulfilmentError, scanBody } from "@/lib/fulfilment/http";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const body = scanBody.parse(await request.json());
    return NextResponse.json(await scanPick(id, body.code, authCheck.user!.id, body.weightMilli));
  } catch (error) {
    return fulfilmentError(error);
  }
}
