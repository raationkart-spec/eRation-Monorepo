import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { pinSchema } from "@/lib/schemas/pos";
import { parseBody, posEndpoint } from "@/lib/pos/operations";
import { setStaffPin } from "@/lib/pos/pin";

const input = z.object({ pin: pinSchema });

export function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return posEndpoint(async actor => {
    const { pin } = await parseBody(request, input);
    await setStaffPin(actor, (await params).id, pin);
    return NextResponse.json({ success: true });
  });
}
