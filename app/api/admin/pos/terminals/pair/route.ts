import { NextRequest, NextResponse } from "next/server";
import { pairTerminalSchema } from "@/lib/schemas/pos";
import { parseBody, posEndpoint, posResponse } from "@/lib/pos/operations";
import { getClientIp, rateLimitAsync } from "@/lib/rateLimit";
import { createPairing, exchangePairing } from "@/lib/pos/terminals";

export function POST(request: NextRequest) {
  return posResponse(async () => {
    const input = await parseBody(request, pairTerminalSchema);
    const headers = { "Cache-Control": "no-store" };
    if (input.action === "exchange") {
      if (!(await rateLimitAsync(`pos-pair:${getClientIp(request)}`, 10, 60_000))) {
        return NextResponse.json({ error: "Too many pairing attempts. Try again in a minute." }, { status: 429, headers });
      }
      return NextResponse.json(await exchangePairing(input.code, input.deviceFingerprint), { headers });
    }
    return posEndpoint(async actor => NextResponse.json(await createPairing(actor, input.name, input.storeId), {
      status: 201, headers,
    }));
  });
}
