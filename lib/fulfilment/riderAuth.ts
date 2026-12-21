import { NextRequest, NextResponse } from "next/server";
import { resolveRequester } from "@/lib/orders/access";

/** Mobile bearer / session caller whose role in the DATABASE is RIDER (token role claims are ignored). */
export async function requireRider(request: NextRequest) {
  const requester = await resolveRequester(request);
  if (!requester) return { response: NextResponse.json({ error: "Authentication required" }, { status: 401 }) };
  if (requester.role !== "RIDER") return { response: NextResponse.json({ error: "Rider access only" }, { status: 403 }) };
  return { rider: requester };
}
