import { NextRequest, NextResponse } from "next/server";
import { posReturnSchema } from "@/lib/schemas/pos";
import { parseBody, posEndpoint } from "@/lib/pos/operations";
import { returnSale } from "@/lib/pos/returnService";

import { checkTerminalToken } from "@/lib/pos/terminals";

export function POST(request: NextRequest) {
  return posEndpoint(async actor => {
    const input = await parseBody(request, posReturnSchema);
    await checkTerminalToken(request.headers.get("X-Terminal-Token"), input.terminalId);
    return NextResponse.json(await returnSale(actor, input), { status: 201 });
  });
}
