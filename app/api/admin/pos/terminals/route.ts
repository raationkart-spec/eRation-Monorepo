import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { posEndpoint, requirePermission } from "@/lib/pos/operations";
import { terminalSummary } from "@/lib/pos/terminals";

export function GET() {
  return posEndpoint(async actor => {
    requirePermission(actor, "pos.shift");
    const terminals = await db.terminal.findMany({
      where: { pairingCodeHash: null }, select: terminalSummary, orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return NextResponse.json({ terminals });
  });
}
