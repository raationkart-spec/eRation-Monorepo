import crypto from "crypto";
import { canonicalOrderQuantities } from "@/lib/inventory/concurrency";
import {
  sanitizeCustomerName,
  sanitizeCustomerPhone,
  sanitizeReference,
  sanitizeNotes,
} from "./payload";

const POS_IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function getPosIdempotencyExpiry(): Date {
  return new Date(Date.now() + POS_IDEMPOTENCY_TTL_MS);
}

/**
 * Computes a canonical SHA-256 hash of the checkout request payload.
 * Normalizes item quantities by aggregating duplicate lines and sorting deterministically by productId.
 * Includes all business-relevant fields: aggregated items, payment method, tendered amount, payment reference,
 * normalized customer fields, and notes.
 * Enforces identical length bounds as DB persistence to ensure 100% semantic consistency.
 */
export function computePosRequestHash(
  items: Parameters<typeof canonicalOrderQuantities>[0],
  payment: { method?: string; tendered?: number; reference?: string },
  customer?: { name?: string; phone?: string },
  notes?: string | null
): string {
  const aggregatedItems = canonicalOrderQuantities(items);

  const canonicalPayload = {
    items: aggregatedItems,
    method: String(payment?.method || "CASH").toUpperCase().trim(),
    tendered:
      payment?.tendered !== undefined && payment?.tendered !== null
        ? Number(payment.tendered)
        : null,
    reference: sanitizeReference(payment?.reference),
    customer: {
      name: sanitizeCustomerName(customer?.name),
      phone: sanitizeCustomerPhone(customer?.phone),
    },
    notes: sanitizeNotes(notes),
  };

  return crypto
    .createHash("sha256")
    .update(JSON.stringify(canonicalPayload))
    .digest("hex");
}

/** Sale inputs are normalized by the schema. Line order affects discount allocation. */
export function computeSaleRequestHash(payload: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}
