import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { PosError } from "./operations";
import { authenticateTerminal, extractTerminalToken } from "./terminals";

type ShiftIdentity = { terminalId: string; shiftId: string; cashierId: string };

export const DEFAULT_OFFLINE_GRANT_TTL_MS = 24 * 60 * 60 * 1000;
const OFFLINE_SHIFT_GRACE_MS = 5 * 60 * 1000;

function signOfflineGrant(
  { terminalId, shiftId, cashierId }: ShiftIdentity,
  token: string,
  expiresAtMs: number,
) {
  const secret = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (!secret) throw new PosError(503, "Offline authorization is not configured");
  return createHmac("sha256", secret)
    .update(JSON.stringify(["quickcart-pos-offline-v1", terminalId, shiftId, cashierId, token, expiresAtMs]))
    .digest("base64url");
}

export function offlineGrant(
  identity: ShiftIdentity,
  token: string,
  expiresAtMs = Date.now() + DEFAULT_OFFLINE_GRANT_TTL_MS,
) {
  const exp = Math.trunc(expiresAtMs);
  const sig = signOfflineGrant(identity, token, exp);
  return `${exp}.${sig}`;
}

export async function authenticateOfflineCashier(
  request: NextRequest,
  input: ShiftIdentity & { offlineGrant: string; createdAtClient?: string | Date },
) {
  await authenticateTerminal(request, input.terminalId);
  const dot = input.offlineGrant.indexOf(".");
  if (dot <= 0) {
    throw new PosError(403, "Invalid cashier authorization for this terminal and shift");
  }
  const expiresAtMs = Number(input.offlineGrant.slice(0, dot));
  const presentedSig = input.offlineGrant.slice(dot + 1);
  if (!Number.isSafeInteger(expiresAtMs) || !presentedSig) {
    throw new PosError(403, "Invalid cashier authorization for this terminal and shift");
  }
  const expectedSig = signOfflineGrant(input, extractTerminalToken(request)!, expiresAtMs);
  const presented = Buffer.from(presentedSig);
  if (presented.length !== expectedSig.length || !timingSafeEqual(presented, Buffer.from(expectedSig))) {
    throw new PosError(403, "Invalid cashier authorization for this terminal and shift");
  }
  if (Date.now() > expiresAtMs) {
    throw new PosError(403, "Offline cashier authorization has expired");
  }

  const shift = await db.shift.findUnique({
    where: { id: input.shiftId },
    select: { id: true, terminalId: true, cashierId: true, status: true, openedAt: true, closedAt: true },
  });
  if (!shift || shift.terminalId !== input.terminalId || shift.cashierId !== input.cashierId) {
    throw new PosError(403, "Offline cashier authorization does not match shift");
  }
  if (shift.status !== "OPEN") {
    if (!input.createdAtClient || !shift.closedAt) {
      throw new PosError(403, "Offline cashier authorization is no longer valid for closed shift");
    }
    const clientTime = new Date(input.createdAtClient).getTime();
    if (
      Number.isNaN(clientTime) ||
      clientTime < shift.openedAt.getTime() ||
      clientTime > shift.closedAt.getTime() + OFFLINE_SHIFT_GRACE_MS
    ) {
      throw new PosError(403, "Offline sale timestamp is outside the closed shift window");
    }
  }

  const actor = await db.user.findUnique({
    where: { id: input.cashierId, isActive: true, role: { in: ["ADMIN", "MANAGER", "CASHIER"] } },
    select: { id: true, name: true, role: true, permissions: true },
  });
  if (!actor) throw new PosError(403, "Cashier is no longer authorized");
  return actor;
}
