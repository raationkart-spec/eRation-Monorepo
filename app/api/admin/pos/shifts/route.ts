import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { posEndpoint, PosError, requirePermission } from "@/lib/pos/operations";
import { terminalSummary } from "@/lib/pos/terminals";

export function GET(request: NextRequest) {
  return posEndpoint(async actor => {
    requirePermission(actor, "pos.shift");
    if (actor.role === "CASHIER") throw new PosError(403, "Manager access required");
    const terminalId = request.nextUrl.searchParams.get("terminalId") ?? undefined;
    const before = request.nextUrl.searchParams.get("before");
    const beforeDate = before === null ? undefined : new Date(before);
    if (beforeDate && Number.isNaN(beforeDate.getTime())) throw new PosError(400, "Invalid before date");
    const shifts = await db.shift.findMany({
      where: { terminalId, openedAt: { lt: beforeDate } },
      select: {
        id: true, status: true, terminal: { select: terminalSummary }, cashier: { select: { id: true, name: true } },
        openedAt: true, closedAt: true, expectedCash: true, countedCash: true, variance: true,
      },
      orderBy: [{ openedAt: "desc" }, { id: "desc" }], take: 50,
    });
    return NextResponse.json({ shifts });
  });
}
