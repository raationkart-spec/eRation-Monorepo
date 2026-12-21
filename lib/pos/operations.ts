import type { Prisma, Shift } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import type { ZodType } from "zod";
import { assertAuthorizedRoles, type AuthCheckResult } from "@/lib/authGuard";
import { hasPermission } from "@/lib/auth/permissions";
import { BillingError } from "@/lib/billing/errors";
import { InsufficientStockError, InvalidSaleQuantityError, runWithTransactionRetry } from "@/lib/inventory/concurrency";
import { db } from "@/lib/db";

export type PosActor = NonNullable<AuthCheckResult["user"]>;
export type Tx = Prisma.TransactionClient;
export const INT_MAX = 2_147_483_647;

export class PosError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function requirePermission(actor: PosActor, permission: string) {
  if (!hasPermission(actor, permission)) throw new PosError(403, `Permission required: ${permission}`);
}

export async function parseBody<T>(request: NextRequest, schema: ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new PosError(400, parsed.error.issues[0].message);
  return parsed.data;
}

export async function posEndpoint(handler: (actor: PosActor) => Promise<NextResponse>) {
  return posResponse(async () => {
    const check = await assertAuthorizedRoles();
    if (!check.authorized) return check.response!;
    return handler(check.user!);
  });
}

export async function posResponse(handler: () => Promise<NextResponse>) {
  try {
    return await handler();
  } catch (error) {
    if (error instanceof PosError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof BillingError || error instanceof InvalidSaleQuantityError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof InsufficientStockError) {
      return NextResponse.json({ error: error.message, productId: error.productId, available: error.available, requested: error.requested }, { status: 409 });
    }
    const code = (error as { code?: string })?.code;
    if (code === "P2002") return NextResponse.json({ error: "A conflicting record already exists" }, { status: 409 });
    if (["P2024", "P2028", "P2034"].includes(code ?? "")) {
      return NextResponse.json({ error: "Database temporarily busy. Retry shortly." }, { status: 503, headers: { "Retry-After": "1" } });
    }
    console.error("POS operation failed", error);
    return NextResponse.json({ error: "Internal server error processing POS operation" }, { status: 500 });
  }
}

export function posTransaction<T>(run: (tx: Tx) => Promise<T>) {
  return runWithTransactionRetry(() => db.$transaction(run, { maxWait: 10000, timeout: 15000 }));
}

export async function lockOpenShift(tx: Tx, actor: PosActor, shiftId: string, terminalId?: string, allowManager = false, allowClosed = false) {
  const [shift] = await tx.$queryRaw<Shift[]>`
    SELECT * FROM "Shift" WHERE "id" = ${shiftId} AND ("status" = 'OPEN' OR ${allowClosed}) FOR UPDATE
  `;
  if (!shift || (terminalId && shift.terminalId !== terminalId) ||
      (shift.cashierId !== actor.id && !(allowManager && actor.role !== "CASHIER"))) {
    throw new PosError(409, "An open shift for this cashier and terminal is required");
  }
  return shift;
}

export function storeConfig(tx: Tx, storeId: string) {
  return tx.storeConfig.findUnique({ where: { id: storeId === "main" ? "default" : storeId } });
}

export function audit(tx: Tx, actor: PosActor, action: string, entity: string, entityId: string, after: Prisma.InputJsonObject, before?: Prisma.InputJsonObject) {
  return tx.auditLog.create({ data: { actorId: actor.id, action, entity, entityId, before, after } });
}

export function requireDrawerCash(shift: Shift, amount: number) {
  if (amount > shift.expectedCash) throw new PosError(409, "Insufficient cash in drawer");
}

export function moneySum(values: number[]) {
  const total = values.reduce((sum, n) => sum + n, 0);
  if (total > INT_MAX) throw new PosError(400, "Amount exceeds supported range");
  return total;
}
