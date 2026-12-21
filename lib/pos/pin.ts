import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { User } from "@prisma/client";
import { audit, type PosActor, PosError, posTransaction } from "./operations";

const derive = promisify(scrypt);
const LOCK_MS = 15 * 60 * 1000;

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
    await audit(tx, actor, "pos.pin_set", "User", id, {});
  });
}

type PinUser = Pick<User, "id" | "role" | "name" | "isActive" | "posPinHash" | "posPinFailures" | "posPinLockedUntil">;

/** Failure counters commit before converting a rejected PIN to an HTTP error. */
export async function verifyStaffPin(id: string, pin: string, managerOnly = false) {
  const result = await posTransaction(async tx => {
    const [user] = await tx.$queryRaw<PinUser[]>`
      SELECT id, role, name, "isActive", "posPinHash", "posPinFailures", "posPinLockedUntil"
      FROM "User" WHERE id = ${id} FOR UPDATE
    `;
    if (!user?.isActive || !user.posPinHash || user.role === "CUSTOMER" || (managerOnly && user.role !== "ADMIN" && user.role !== "MANAGER")) {
      return { status: 403 } as const;
    }
    const now = Date.now();
    if (user.posPinLockedUntil && user.posPinLockedUntil.getTime() > now) return { status: 423 } as const;
    const [, salt, hash] = user.posPinHash.split(":");
    const expected = Buffer.from(hash ?? "", "hex");
    const actual = salt ? await derive(pin, salt, 64) as Buffer : Buffer.alloc(0);
    if (!actual.length || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      const failures = user.posPinLockedUntil ? 1 : user.posPinFailures + 1;
      const locked = failures >= 5;
      await tx.user.update({ where: { id }, data: {
        posPinFailures: failures, posPinLockedUntil: locked ? new Date(now + LOCK_MS) : null,
      } });
      return { status: locked ? 423 : 403 } as const;
    }
    if (user.posPinFailures || user.posPinLockedUntil) {
      await tx.user.update({ where: { id }, data: { posPinFailures: 0, posPinLockedUntil: null } });
    }
    return { status: 200, user: { id, name: user.name, role: user.role }, hash: user.posPinHash } as const;
  });
  if (result.status === 423) throw new PosError(423, "PIN is locked for 15 minutes");
  if (result.status !== 200) throw new PosError(403, "Invalid staff PIN");
  return result;
}
