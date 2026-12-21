import { db } from "@/lib/db";
import { resolveRequester } from "@/lib/orders/access";
import { NextRequest, NextResponse } from "next/server";

export async function GET(request: NextRequest) {
  const requester = await resolveRequester(request);
  if (!requester) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const user = await db.user.findUnique({
    where: { id: requester.id },
    select: { tokenBalance: true },
  });

  return NextResponse.json({ tokenBalance: user?.tokenBalance ?? 0 });
}
