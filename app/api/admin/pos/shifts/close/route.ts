import { NextRequest, NextResponse } from "next/server";
import { closeShiftSchema } from "@/lib/schemas/pos";
import { parseBody, posEndpoint } from "@/lib/pos/operations";
import { closeShift } from "@/lib/pos/shifts";
import { checkTerminalToken } from "@/lib/pos/terminals";

export function POST(request: NextRequest) {
  return posEndpoint(async actor => {
    const input = await parseBody(request, closeShiftSchema);
    await checkTerminalToken(request.headers.get("X-Terminal-Token"), input.terminalId);
    return NextResponse.json(await closeShift(actor, input));
  });
}
