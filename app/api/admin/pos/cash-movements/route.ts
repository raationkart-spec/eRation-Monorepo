import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { cashMovementSchema, offlineIdentity } from "@/lib/schemas/pos";
import { addCashMovement, listCashMovements } from "@/lib/pos/cashMovements";
import { authenticateOfflineCashier } from "@/lib/pos/offlineAuth";
import { parseBody, posEndpoint, PosError, posResponse } from "@/lib/pos/operations";
import { validateIdempotencyKey } from "@/lib/pos/payload";
import { checkTerminalToken } from "@/lib/pos/terminals";

export function POST(request: NextRequest) {
  return posResponse(async () => {
    const token = request.headers.get("X-Terminal-Token");
    let preCheckedActor: Awaited<ReturnType<typeof assertAuthorizedRoles>>["user"] | undefined;
    if (!token) {
      const check = await assertAuthorizedRoles();
      if (!check.authorized) return check.response!;
      preCheckedActor = check.user!;
    }
    const input = await parseBody(request, cashMovementSchema);
    let actor;
    if (input.isOffline || input.offlineGrant) {
      const identity = offlineIdentity.safeParse(input);
      if (!identity.success) throw new PosError(400, "Cashier authorization is required for offline cash movements");
      actor = await authenticateOfflineCashier(request, { ...input, ...identity.data });
    } else {
      if (!preCheckedActor) {
        const check = await assertAuthorizedRoles();
        if (!check.authorized) return check.response!;
        preCheckedActor = check.user!;
      }
      actor = preCheckedActor;
      await checkTerminalToken(token, input.terminalId);
    }
    const rawKey = request.headers.get("Idempotency-Key") || request.headers.get("x-idempotency-key") || input.idempotencyKey;
    let cleanKey: string | undefined;
    if (rawKey !== undefined) {
      const key = validateIdempotencyKey(rawKey);
      if (!key.valid) throw new PosError(400, key.error!);
      cleanKey = key.cleanKey;
    }
    return NextResponse.json(await addCashMovement(actor, input, cleanKey), { status: 201 });
  });
}

export function GET(request: NextRequest) {
  return posEndpoint(async actor => {
    const terminalId = request.nextUrl.searchParams.get("terminalId") ?? undefined;
    if (terminalId) await checkTerminalToken(request.headers.get("X-Terminal-Token"), terminalId);
    return NextResponse.json(await listCashMovements(actor, terminalId));
  });
}
