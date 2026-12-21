import { NextRequest, NextResponse } from "next/server";
import { verifyPinSchema } from "@/lib/schemas/pos";
import { parseBody, posEndpoint, PosError } from "@/lib/pos/operations";
import { verifyStaffPin } from "@/lib/pos/pin";

export function POST(request: NextRequest) {
  return posEndpoint(async (actor) => {
    const { userId, pin } = await parseBody(request, verifyPinSchema);
    if (userId !== actor.id) {
      throw new PosError(403, "You can only verify your own PIN");
    }
    const { user } = await verifyStaffPin(userId, pin, { actorId: actor.id });
    return NextResponse.json({ verified: true, user }, { headers: { "Cache-Control": "no-store" } });
  });
}
