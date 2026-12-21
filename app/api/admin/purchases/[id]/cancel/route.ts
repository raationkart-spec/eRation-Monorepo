import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { cancelPurchase } from "@/lib/purchasing/service";
import { purchaseError } from "@/lib/purchasing/http";

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    return NextResponse.json(await cancelPurchase(id, authCheck.user!.id));
  } catch (error) {
    return purchaseError(error);
  }
}
