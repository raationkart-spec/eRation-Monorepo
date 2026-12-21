import { NextRequest, NextResponse } from "next/server";
import { openShiftSchema } from "@/lib/schemas/pos";
import { parseBody, posEndpoint } from "@/lib/pos/operations";
import { openShift } from "@/lib/pos/shifts";
import { checkTerminalToken } from "@/lib/pos/terminals";

export function POST(request: NextRequest) {
  return posEndpoint(async actor => {
    const input = await parseBody(request, openShiftSchema);
    await checkTerminalToken(request.headers.get("X-Terminal-Token"), input.terminalId);
    return NextResponse.json(await openShift(actor, input), { status: 201 });
  });
}
