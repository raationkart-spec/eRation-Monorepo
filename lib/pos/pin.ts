import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { User } from "@prisma/client";
import { rateLimitAsync } from "@/lib/rateLimit";
import { audit, type PosActor, PosError, posTransaction } from "./operations";

const derive = promisify(scrypt);
const LOCK_BASE_MS = 15 * 60 * 1000; // 15 minutes
const LOCK_MAX_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_FAILURES_BEFORE_LOCK = 5;

type PairAttemptState = {
  failures: number;
  lockLevel: number;
  lockedUntil: number;
};

const pairAttempts = new Map<string, PairAttemptState>();

export function resetPinAttempts() {
  pairAttempts.clear();
}

function clearTargetAttempts(targetId: string) {
  for (const key of pairAttempts.keys()) {
    if (key.endsWith(`:${targetId}`)) {
      pairAttempts.delete(key);
    }
  }
}

function computeLockDurationMs(lockLevel: number): number {
  return Math.min(LOCK_MAX_MS, LOCK_BASE_MS * Math.pow(4, Math.max(0, lockLevel - 1)));
}

function formatLockDuration(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes >= 60) {
    const hours = Math.round(minutes / 60);
    return `${hours} hour${hours === 1 ? "" : "s"}`;
  }
  return `${minutes} minutes`;
}

export async function setStaffPin(actor: PosActor, id: string, pin: string) {
  if (actor.role !== "ADMIN") throw new PosError(403, "Admin access required");
  const salt = randomBytes(16).toString("hex");
  const key = await derive(pin, salt, 64) as Buffer;
  await posTransaction(async tx => {
    const updated = await tx.user.updateMany({
      where: { id, role: { in: ["ADMIN", "MANAGER", "CASHIER"] }, isActive: true },
      data: { posPinHash: `scrypt:${salt}:${key.toString("hex")}`, posPinFailures: 0, posPinLockedUntil: null },
    });
    if (!updated.count) throw new PosError(404, "Active staff account not found");
    clearTargetAttempts(id);
    await audit(tx, actor, "pos.pin_set", "User", id, {});
  });
}

type PinUser = Pick<User, "id" | "role" | "name" | "isActive" | "posPinHash" | "posPinFailures" | "posPinLockedUntil">;

export type VerifyPinOptions = boolean | { managerOnly?: boolean; actorId?: string };

/** Failure counters are tracked per (actor, target) pair so third-party guesses cannot lock a manager. */
export async function verifyStaffPin(id: string, pin: string, options: VerifyPinOptions = false) {
  const managerOnly = typeof options === "boolean" ? options : Boolean(options.managerOnly);
  const actorId = (typeof options === "object" && options.actorId) ? options.actorId : id;
  const pairKey = `${actorId}:${id}`;

  if (!(await rateLimitAsync(`pos-pin:actor:${actorId}`, 20, 15 * 60 * 1000))) {
    throw new PosError(429, "Too many PIN attempts. Please try again later.");
  }
  if (!(await rateLimitAsync(`pos-pin:pair:${pairKey}`, 10, 15 * 60 * 1000))) {
    throw new PosError(429, "Too many PIN attempts for this staff member. Please try again later.");
  }

  const now = Date.now();
  const existingPair = pairAttempts.get(pairKey);
  if (existingPair && existingPair.lockedUntil > now) {
    throw new PosError(423, `PIN is locked for ${formatLockDuration(existingPair.lockedUntil - now)}`);
  }

  const result = await posTransaction(async tx => {
    const [user] = await tx.$queryRaw<PinUser[]>`
      SELECT id, role, name, "isActive", "posPinHash", "posPinFailures", "posPinLockedUntil"
      FROM "User" WHERE id = ${id} FOR UPDATE
    `;
    if (!user?.isActive || !user.posPinHash || user.role === "CUSTOMER" || (managerOnly && user.role !== "ADMIN" && user.role !== "MANAGER")) {
      return { status: 403 } as const;
    }
    if (actorId === id && user.posPinLockedUntil && user.posPinLockedUntil.getTime() > now) {
      return { status: 423, lockedUntil: user.posPinLockedUntil.getTime() } as const;
    }
    const [, salt, hash] = user.posPinHash.split(":");
    const expected = Buffer.from(hash ?? "", "hex");
    const actual = salt ? await derive(pin, salt, 64) as Buffer : Buffer.alloc(0);
    if (!actual.length || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      if (actorId === id) {
        const prev = pairAttempts.get(pairKey);
        const failures = (prev?.failures ?? user.posPinFailures) + 1;
        let lockLevel = prev?.lockLevel ?? 0;
        let lockedUntil = 0;
        if (lockLevel > 0 || failures >= MAX_FAILURES_BEFORE_LOCK) {
          lockLevel += 1;
          lockedUntil = now + computeLockDurationMs(lockLevel);
        }
        await tx.user.update({
          where: { id },
          data: {
            posPinFailures: failures,
            posPinLockedUntil: lockedUntil ? new Date(lockedUntil) : null,
          },
        });
      }
      return { status: "WRONG_PIN" } as const;
    }
    if (actorId === id && (user.posPinFailures || user.posPinLockedUntil)) {
      await tx.user.update({ where: { id }, data: { posPinFailures: 0, posPinLockedUntil: null } });
    }
    return { status: 200, user: { id, name: user.name, role: user.role }, hash: user.posPinHash } as const;
  });

  if (result.status === 423) {
    throw new PosError(423, `PIN is locked for ${formatLockDuration(result.lockedUntil - now)}`);
  }

  if (result.status === "WRONG_PIN") {
    const prev = pairAttempts.get(pairKey);
    const failures = (prev?.failures ?? 0) + 1;
    let lockLevel = prev?.lockLevel ?? 0;
    let lockedUntil = 0;
    if (lockLevel > 0 || failures >= MAX_FAILURES_BEFORE_LOCK) {
      lockLevel += 1;
      const durationMs = computeLockDurationMs(lockLevel);
      lockedUntil = now + durationMs;
      pairAttempts.set(pairKey, { failures, lockLevel, lockedUntil });
      throw new PosError(423, `PIN is locked for ${formatLockDuration(durationMs)}`);
    }
    pairAttempts.set(pairKey, { failures, lockLevel, lockedUntil });
    throw new PosError(403, "Invalid staff PIN");
  }

  if (result.status !== 200) throw new PosError(403, "Invalid staff PIN");
  pairAttempts.delete(pairKey);
  return result;
}
