import { createHash } from "crypto";
import { canonicalOrderQuantities, type InventoryItemRequest } from "@/lib/inventory/concurrency";
import { validateIdempotencyKey } from "@/lib/pos/payload";

export { validateIdempotencyKey };

export interface OnlineOrderHashInput {
  items: InventoryItemRequest[];
  customerPhone: string;
  pincode: string;
  paymentMethod: string;
  channel: string;
  couponCode?: string | null;
  tokensToRedeem?: number;
  slotId?: string | null;
}

/**
 * Computes a deterministic SHA-256 hash of an online order checkout payload.
 * Aggregated & sorted items ensure equivalent carts produce identical hashes
 * for safe idempotent replay detection.
 */
export function computeOnlineOrderRequestHash(input: OnlineOrderHashInput): string {
  const normalizedItems = canonicalOrderQuantities(input.items);
  const canonical = {
    items: normalizedItems,
    customerPhone: String(input.customerPhone || "").replace(/\D/g, "").slice(-10),
    pincode: String(input.pincode || "").trim(),
    paymentMethod: String(input.paymentMethod || "COD").trim().toUpperCase(),
    channel: String(input.channel || "ONLINE_WEB").trim().toUpperCase(),
    couponCode: input.couponCode ? String(input.couponCode).trim().toUpperCase() : null,
    tokensToRedeem: Math.max(0, Math.floor(Number(input.tokensToRedeem) || 0)),
    ...(input.slotId ? { slotId: String(input.slotId).trim() } : {}),
  };

  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
