import { NextRequest, NextResponse } from "next/server";
import { posOrderSchema, posSaleSchema } from "@/lib/schemas/pos";
import { rateLimit } from "@/lib/rateLimit";
import { createSale } from "./saleService";
import { parseBody, posEndpoint, PosError } from "./operations";
import { checkTerminalToken } from "./terminals";
import { validateIdempotencyKey } from "./payload";

export function handleSale(request: NextRequest, legacy: boolean) {
  return posEndpoint(async actor => {
    if (!rateLimit(`pos-checkout:${actor.id}`, 180, 60000)) {
      throw new PosError(429, "Too many checkout requests. Please slow down.");
    }
    const body = legacy ? await parseBody(request, posOrderSchema) : await parseBody(request, posSaleSchema);
    const key = validateIdempotencyKey(request.headers.get("Idempotency-Key") || request.headers.get("x-idempotency-key") || body.idempotencyKey);
    if (!key.valid) throw new PosError(400, key.error!);
    const { idempotencyKey: _bodyKey, ...input } = body;
    if ("terminalId" in input) await checkTerminalToken(request.headers.get("X-Terminal-Token"), input.terminalId);
    const result = await createSale(actor, key.cleanKey!, "items" in input ? { legacy: input } : { sale: input });
    return NextResponse.json(result.data, {
      status: result.status,
      headers: result.replay ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  });
}
