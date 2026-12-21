import { createHash, randomBytes } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { reserveBlock } from "@/lib/docs/series";
import { audit, type PosActor, PosError, posTransaction } from "./operations";

export const terminalSummary = {
  id: true, name: true, storeId: true, lastSeenAt: true,
} as const;

export const authenticatedTerminalSelect = {
  id: true,
  name: true,
  storeId: true,
  lastSeenAt: true,
  offlineBlockStart: true,
  offlineBlockEnd: true,
  offlineBlockNext: true,
  offlineBlockPrefix: true,
  offlineBlockFy: true,
} as const;

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function extractTerminalToken(request: NextRequest): string | null {
  const header = request.headers.get("X-Terminal-Token");
  if (header !== null) return header.trim();
  const auth = request.headers.get("Authorization");
  if (auth && auth.startsWith("Bearer ")) {
    return auth.slice(7).trim();
  }
  return null;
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

/** Authenticates a request strictly by terminal token (optionally scoped to expectedTerminalId). */
export async function authenticateTerminal(request: NextRequest, expectedTerminalId?: string) {
  const token = extractTerminalToken(request);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new PosError(401, "Valid terminal token required");
  }
  const terminals = await db.terminal.updateManyAndReturn({
    where: {
      tokenHash: hash(token),
      ...(expectedTerminalId ? { id: expectedTerminalId } : {}),
    },
    data: { lastSeenAt: new Date() },
    select: authenticatedTerminalSelect,
  });
  if (!terminals.length) throw new PosError(401, "Invalid terminal token");
  return terminals[0];
}

export type PosClientAuth =
  | { authorized: true; kind: "terminal"; storeId: string; terminal: Awaited<ReturnType<typeof authenticateTerminal>> }
  | { authorized: true; kind: "staff"; storeId: string; user: PosActor }
  | { authorized: false; response: NextResponse };

/** Authenticates either by terminal token OR by staff session (ADMIN/MANAGER/CASHIER). */
export async function authenticatePosClient(request: NextRequest): Promise<PosClientAuth> {
  const token = extractTerminalToken(request);
  if (token !== null) {
    const terminal = await authenticateTerminal(request);
    return { authorized: true, kind: "terminal", storeId: terminal.storeId, terminal };
  }
  const check = await assertAuthorizedRoles(["ADMIN", "MANAGER", "CASHIER"]);
  if (!check.authorized) {
    return { authorized: false, response: check.response! };
  }
  const storeId = request.nextUrl.searchParams.get("storeId")?.trim() || "main";
  return { authorized: true, kind: "staff", storeId, user: check.user! };
}

/** Reserves an offline invoice-number block for a terminal and persists its bounds. */
export const MAX_INVOICE_BLOCK_SIZE = 500;
export const INVOICE_BLOCK_UNUSED_LIMIT = 50;
export const INVOICE_BLOCKS_PER_DAY = 10;

export function reserveTerminalInvoiceBlock(terminalId: string, size = 200) {
  if (!Number.isInteger(size) || size < 1 || size > MAX_INVOICE_BLOCK_SIZE) {
    throw new PosError(400, `Block size must be an integer between 1 and ${MAX_INVOICE_BLOCK_SIZE}`);
  }
  return posTransaction(async tx => {
    const terminal = await tx.terminal.findUnique({
      where: { id: terminalId },
      select: { id: true, storeId: true, offlineBlockNext: true, offlineBlockEnd: true },
    });
    if (!terminal) throw new PosError(404, "Terminal not found");
    // Abuse guards: numbers burned by repeated reservations create permanent invoice gaps.
    if (terminal.offlineBlockNext != null && terminal.offlineBlockEnd != null) {
      const unused = terminal.offlineBlockEnd - terminal.offlineBlockNext + 1;
      if (unused > INVOICE_BLOCK_UNUSED_LIMIT) {
        throw new PosError(409, `Terminal still has ${unused} unused invoice numbers`);
      }
    }
    const recent = await tx.auditLog.count({
      where: {
        action: "pos.invoice_block.reserve", entity: "Terminal", entityId: terminalId,
        at: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
    });
    if (recent >= INVOICE_BLOCKS_PER_DAY) {
      throw new PosError(429, "Invoice block reservation limit reached for this terminal (10 per day)");
    }
    const block = await reserveBlock(tx, "POS", size, { storeId: terminal.storeId });
    await tx.terminalInvoiceBlock.create({
      data: { terminalId, prefix: block.prefix, fy: block.fy, start: block.start, end: block.end },
    });
    await tx.auditLog.create({
      data: {
        action: "pos.invoice_block.reserve", entity: "Terminal", entityId: terminalId,
        after: { prefix: block.prefix, fy: block.fy, start: block.start, end: block.end, size },
      },
    });
    await tx.terminal.update({
      where: { id: terminalId },
      data: {
        offlineBlockStart: block.start,
        offlineBlockEnd: block.end,
        offlineBlockNext: block.start,
        offlineBlockPrefix: block.prefix,
        offlineBlockFy: block.fy,
      },
    });
    return {
      terminalId: terminal.id,
      storeId: terminal.storeId,
      prefix: block.prefix,
      fy: block.fy,
      start: block.start,
      end: block.end,
      next: block.start,
      size,
    };
  });
}
