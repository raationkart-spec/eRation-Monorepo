import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { posEndpoint, requirePermission, storeConfig } from "@/lib/pos/operations";
import { offlineGrant } from "@/lib/pos/offlineAuth";
import { checkTerminalToken, terminalSummary } from "@/lib/pos/terminals";

export function GET(request: NextRequest) {
  return posEndpoint(async actor => {
    requirePermission(actor, "pos.shift");
    const terminalId = request.nextUrl.searchParams.get("terminalId") ?? undefined;
    const token = request.headers.get("X-Terminal-Token");
    if (terminalId) await checkTerminalToken(token, terminalId);
    const shifts = await db.shift.findMany({
      where: { status: "OPEN", terminalId, cashierId: actor.role === "CASHIER" || !terminalId ? actor.id : undefined },
      include: { terminal: { select: terminalSummary } },
      take: 2, orderBy: { openedAt: "desc" },
    });
    const terminal = shifts[0]?.terminal ?? (terminalId ? await db.terminal.findUnique({
      where: { id: terminalId }, select: terminalSummary,
    }) : null);
    const [config, staff] = await Promise.all([
      storeConfig(db, terminal?.storeId ?? "main"),
      db.user.findMany({
        where: { isActive: true, role: { in: ["ADMIN", "MANAGER", "CASHIER"] }, posPinHash: { not: null } },
        select: { id: true, name: true, role: true }, orderBy: { name: "asc" },
      }),
    ]);
    const shift = shifts.length === 1 ? shifts[0] : null;
    return NextResponse.json({
      shift, shifts, permissions: actor.permissions, staff,
      ...(terminalId && token && {
        terminal,
        cashier: { id: actor.id, name: actor.name ?? "Cashier", role: actor.role },
        offlineGrant: shift?.cashierId === actor.id
          ? offlineGrant({ terminalId, shiftId: shift.id, cashierId: actor.id }, token)
          : null,
      }),
      config: config && {
        roundOffMode: config.roundOffMode, upiVpa: config.upiVpa,
        storeName: config.legalName || config.storeName, storeAddress: config.address,
        storePhone: config.phone, fssai: config.fssaiNumber,
        footerLines: [config.receiptFooter, config.receiptTerms].filter(Boolean),
        cashDenominations: config.cashDenominations, pettyCategories: config.pettyCategories,
        pettyPayoutMaxWithoutApproval: config.pettyPayoutMaxWithoutApproval,
        shortChangeMaxWriteOff: config.shortChangeMaxWriteOff,
      },
    });
  });
}
