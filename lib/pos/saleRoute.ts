import { assertAuthorizedRoles } from "@/lib/authGuard";
import { authenticateOfflineCashier } from "./offlineAuth";
import { offlineIdentity } from "@/lib/schemas/pos";
import { NextRequest, NextResponse } from "next/server";
import { posOrderSchema, posSaleSchema } from "@/lib/schemas/pos";
import { rateLimit } from "@/lib/rateLimit";
import { createSale } from "./saleService";
import { parseBody, posResponse, PosError } from "./operations";
import { checkTerminalToken } from "./terminals";
import { validateIdempotencyKey } from "./payload";

export function handleSale(request: NextRequest, legacy: boolean) {
  return posResponse(async () => {
    const token = request.headers.get("X-Terminal-Token");
    let preCheckedActor: Awaited<ReturnType<typeof assertAuthorizedRoles>>["user"] | undefined;
    if (!token) {
      const check = await assertAuthorizedRoles();
      if (!check.authorized) return check.response!;
      preCheckedActor = check.user!;
    }
    const body = legacy ? await parseBody(request, posOrderSchema) : await parseBody(request, posSaleSchema);
    let actor;
    if ("terminalId" in body && (body.isOffline || body.offlineInvoiceNumber)) {
      const identity = offlineIdentity.safeParse(body);
      if (!identity.success) throw new PosError(400, "Cashier authorization is required for offline sales");
      actor = await authenticateOfflineCashier(request, { ...body, ...identity.data });
    } else {
      if (!preCheckedActor) {
        const check = await assertAuthorizedRoles();
        if (!check.authorized) return check.response!;
        preCheckedActor = check.user!;
      }
      actor = preCheckedActor;
      if ("terminalId" in body) await checkTerminalToken(token, body.terminalId);
    }
    if (!rateLimit(`pos-checkout:${actor.id}`, 180, 60000)) {
      throw new PosError(429, "Too many checkout requests. Please slow down.");
    }
    const key = validateIdempotencyKey(request.headers.get("Idempotency-Key") || request.headers.get("x-idempotency-key") || body.idempotencyKey);
    if (!key.valid) throw new PosError(400, key.error!);
    const { idempotencyKey: _bodyKey, ...input } = body;
    const result = await createSale(actor, key.cleanKey!, "items" in input ? { legacy: input } : { sale: input });
    return NextResponse.json(result.data, {
      status: result.status,
      headers: result.replay ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  });
}
