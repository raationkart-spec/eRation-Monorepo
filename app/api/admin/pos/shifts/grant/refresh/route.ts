import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseBody, posEndpoint, PosError, requirePermission } from "@/lib/pos/operations";
import { DEFAULT_OFFLINE_GRANT_TTL_MS, offlineGrant } from "@/lib/pos/offlineAuth";
import { checkTerminalToken, extractTerminalToken } from "@/lib/pos/terminals";

const refreshGrantSchema = z.object({
  terminalId: z.string().min(1),
  shiftId: z.string().min(1),
});

export function POST(request: NextRequest) {
  return posEndpoint(async (actor) => {
    requirePermission(actor, "pos.shift");
    const { terminalId, shiftId } = await parseBody(request, refreshGrantSchema);
    const token = extractTerminalToken(request);
    await checkTerminalToken(token, terminalId);
    if (!token) {
      throw new PosError(401, "Terminal token required");
    }

    const shift = await db.shift.findUnique({
      where: { id: shiftId },
      select: { id: true, terminalId: true, cashierId: true, status: true },
    });

    if (!shift || shift.terminalId !== terminalId || shift.cashierId !== actor.id || shift.status !== "OPEN") {
      throw new PosError(409, "An open shift for this cashier and terminal is required");
    }

    const grant = offlineGrant({ terminalId, shiftId: shift.id, cashierId: actor.id }, token);
    return NextResponse.json(
      { offlineGrant: grant, expiresInMs: DEFAULT_OFFLINE_GRANT_TTL_MS },
      { headers: { "Cache-Control": "no-store" } },
    );
  });
}
