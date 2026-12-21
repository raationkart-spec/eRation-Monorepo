import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { PosError } from "./operations";
import { authenticateTerminal, extractTerminalToken } from "./terminals";

type ShiftIdentity = { terminalId: string; shiftId: string; cashierId: string };

export function offlineGrant({ terminalId, shiftId, cashierId }: ShiftIdentity, token: string) {
  const secret = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (!secret) throw new PosError(503, "Offline authorization is not configured");
  return createHmac("sha256", secret)
    .update(JSON.stringify(["quickcart-pos-offline-v1", terminalId, shiftId, cashierId, token]))
    .digest("base64url");
}

export async function authenticateOfflineCashier(request: NextRequest, input: ShiftIdentity & { offlineGrant: string }) {
  await authenticateTerminal(request, input.terminalId);
  const expected = offlineGrant(input, extractTerminalToken(request)!);
  const presented = Buffer.from(input.offlineGrant);
  if (presented.length !== expected.length || !timingSafeEqual(presented, Buffer.from(expected))) {
    throw new PosError(403, "Invalid cashier authorization for this terminal and shift");
  }

  const actor = await db.user.findUnique({
    where: { id: input.cashierId, isActive: true, role: { in: ["ADMIN", "MANAGER", "CASHIER"] } },
    select: { id: true, name: true, role: true, permissions: true },
  });
  if (!actor) throw new PosError(403, "Cashier is no longer authorized");
  return actor;
}
