import { NextRequest, NextResponse } from "next/server";
import { verifyPinSchema } from "@/lib/schemas/pos";
import { parseBody, posEndpoint } from "@/lib/pos/operations";
import { verifyStaffPin } from "@/lib/pos/pin";

export function POST(request: NextRequest) {
  return posEndpoint(async () => {
    const { userId, pin } = await parseBody(request, verifyPinSchema);
    const { user } = await verifyStaffPin(userId, pin);
    return NextResponse.json({ verified: true, user }, { headers: { "Cache-Control": "no-store" } });
  });
}
