import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { audit, type PosActor, PosError, posTransaction } from "./operations";

export const terminalSummary = {
  id: true, name: true, storeId: true, lastSeenAt: true,
} as const;

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function createPairing(actor: PosActor, name: string, storeId: string) {
  if (actor.role !== "ADMIN") throw new PosError(403, "Admin access required");
  const code = randomBytes(16).toString("hex");
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  return posTransaction(async tx => {
    const terminal = await tx.terminal.create({
      data: {
        name, storeId, deviceFingerprint: `pending:${randomBytes(16).toString("hex")}`,
        pairingCodeHash: hash(code), pairingExpiresAt: expiresAt,
      },
      select: terminalSummary,
    });
    await audit(tx, actor, "pos.pairing_created", "Terminal", terminal.id, { name, storeId });
    return { terminal, code, expiresAt };
  });
}

export async function exchangePairing(code: string, deviceFingerprint: string) {
  if (deviceFingerprint.startsWith("pending:")) throw new PosError(400, "Invalid device fingerprint");
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const terminals = await db.terminal.updateManyAndReturn({
    where: { pairingCodeHash: hash(code), pairingExpiresAt: { gt: now } },
    data: { pairingCodeHash: null, pairingExpiresAt: null, deviceFingerprint, tokenHash: hash(token), lastSeenAt: now },
    select: terminalSummary,
  });
  if (!terminals.length) throw new PosError(409, "Pairing code is expired or already used");
  return { terminal: terminals[0], token };
}

/** Paired clients may prove terminal identity in addition to the staff session. */
export async function checkTerminalToken(token: string | null, terminalId: string) {
  if (token === null) return;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new PosError(401, "Invalid terminal token");
  const terminal = await db.terminal.updateMany({
    where: { id: terminalId, tokenHash: hash(token) }, data: { lastSeenAt: new Date() },
  });
  if (!terminal.count) throw new PosError(401, "Invalid terminal token");
}
