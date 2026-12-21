import { toStockMilli, withLegacyStock } from "@/lib/inventory/quantity";
import { withLegacyMovement } from "@/lib/inventory/ledger";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { runWithTransactionRetry } from "@/lib/inventory/concurrency";
import { adjustProductStockAtomic } from "@/lib/inventory/ledger";

export const maxDuration = 30;

const ALLOWED_TYPES = new Set([
  "RESTOCK_PURCHASE",
  "MANUAL_ADJUSTMENT",
  "DAMAGE_SHRINKAGE",
]);

/**
 * POST /api/admin/inventory/adjust
 * Atomically adjusts store stock (Restock Purchase, Manual Adjustment, or Damage/Shrinkage)
 * and records an immutable StockMovement ledger entry.
 */
export async function POST(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;

    const body = await request.json();
    const { productId, delta, deltaMilli, type, reason } = body || {};

    if (!ALLOWED_TYPES.has(type)) {
      return NextResponse.json(
        { error: "Invalid adjustment type. Allowed: RESTOCK_PURCHASE, MANUAL_ADJUSTMENT, DAMAGE_SHRINKAGE" },
        { status: 400 }
      );
    }

    const parsedDelta = toStockMilli(deltaMilli, delta);
    const result = await runWithTransactionRetry(async () => {
      return await db.$transaction(
        async (tx) => {
          return await adjustProductStockAtomic(tx, {
            productId: String(productId || ""),
            deltaMilli: parsedDelta,
            type,
            reason: String(reason || ""),
            actorId: authCheck.user!.id,
          });
        },
        { timeout: 5000, maxWait: 2000 }
      );
    });

    return NextResponse.json({ product: withLegacyStock(result.product), movement: withLegacyMovement(result.movement) }, { status: 200 });
  } catch (error: any) {
    const msg = String(error?.message || "");
    if (
      error instanceof RangeError ||
      msg.includes("required") ||
      msg.includes("must be") ||
      msg.includes("exceeds maximum") ||
      msg.includes("Cannot reduce") ||
      msg.includes("Insufficient stock") ||
      msg.includes("Product not found")
    ) {
      const status = msg.includes("Product not found")
        ? 404
        : msg.includes("Insufficient stock") || msg.includes("Cannot reduce")
          ? 409
          : 400;
      return NextResponse.json({ error: msg }, { status });
    }

    console.error("POST /api/admin/inventory/adjust error:", error);
    return NextResponse.json(
      { error: "Failed to adjust inventory" },
      { status: 500 }
    );
  }
}
