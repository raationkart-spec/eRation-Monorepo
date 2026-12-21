import { NextRequest, NextResponse } from "next/server";
import { reverseCashSchema } from "@/lib/schemas/pos";
import { reverseCashMovement } from "@/lib/pos/cashMovements";
import { parseBody, posEndpoint } from "@/lib/pos/operations";
import { checkTerminalToken } from "@/lib/pos/terminals";

export function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return posEndpoint(async actor => {
    const input = await parseBody(request, reverseCashSchema);
    await checkTerminalToken(request.headers.get("X-Terminal-Token"), input.terminalId);
    return NextResponse.json(await reverseCashMovement(actor, (await params).id, input), { status: 201 });
  });
}
