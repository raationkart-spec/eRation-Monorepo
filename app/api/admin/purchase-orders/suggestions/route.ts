import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { getReorderSuggestions } from "@/lib/purchasing/reorder";
import { purchaseError } from "@/lib/purchasing/http";

export const maxDuration = 30;

export async function GET(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const sp = request.nextUrl.searchParams;
    const num = (k: string) => (sp.get(k) && Number.isFinite(Number(sp.get(k))) ? Number(sp.get(k)) : undefined);
    return NextResponse.json(await getReorderSuggestions({ coverDays: num("days"), leadDays: num("lead") }));
  } catch (error) {
    return purchaseError(error);
  }
}
