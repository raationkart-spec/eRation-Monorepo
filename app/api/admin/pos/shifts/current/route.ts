import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { posEndpoint, requirePermission } from "@/lib/pos/operations";
import { checkTerminalToken, terminalSummary } from "@/lib/pos/terminals";

export function GET(request: NextRequest) {
  return posEndpoint(async actor => {
    requirePermission(actor, "pos.shift");
    const terminalId = request.nextUrl.searchParams.get("terminalId") ?? undefined;
    if (terminalId) await checkTerminalToken(request.headers.get("X-Terminal-Token"), terminalId);
    const shifts = await db.shift.findMany({
      where: { status: "OPEN", terminalId, cashierId: actor.role === "CASHIER" || !terminalId ? actor.id : undefined },
      include: { terminal: { select: terminalSummary } },
      take: 2, orderBy: { openedAt: "desc" },
    });
    return NextResponse.json({ shift: shifts.length === 1 ? shifts[0] : null, shifts });
  });
}
