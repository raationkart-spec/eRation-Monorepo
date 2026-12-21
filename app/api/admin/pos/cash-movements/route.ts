import { NextRequest, NextResponse } from "next/server";
import { cashMovementSchema } from "@/lib/schemas/pos";
import { addCashMovement, listCashMovements } from "@/lib/pos/cashMovements";
import { parseBody, posEndpoint } from "@/lib/pos/operations";
import { checkTerminalToken } from "@/lib/pos/terminals";

export function POST(request: NextRequest) {
  return posEndpoint(async actor => {
    const input = await parseBody(request, cashMovementSchema);
    await checkTerminalToken(request.headers.get("X-Terminal-Token"), input.terminalId);
    return NextResponse.json(await addCashMovement(actor, input), { status: 201 });
  });
}

export function GET(request: NextRequest) {
  return posEndpoint(async actor => {
    const terminalId = request.nextUrl.searchParams.get("terminalId") ?? undefined;
    if (terminalId) await checkTerminalToken(request.headers.get("X-Terminal-Token"), terminalId);
    return NextResponse.json(await listCashMovements(actor, terminalId));
  });
}
