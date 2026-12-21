import { NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { listRiders, riderPending } from "@/lib/fulfilment/rider";
import { db } from "@/lib/db";
import { fulfilmentError } from "@/lib/fulfilment/http";

export async function GET() {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER", "CASHIER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const riders = await listRiders();
    const withCash = await Promise.all(riders.map(async (r) => ({ ...r, ...(await riderPending(db, r.id)) })));
    return NextResponse.json({ riders: withCash });
  } catch (error) {
    return fulfilmentError(error);
  }
}
