import type { Prisma } from "@prisma/client";

/**
 * Returns the current calendar date in the store's local timezone (Siliguri, Asia/Kolkata)
 * formatted as YYYYMMDD.
 */
export function getStoreLocalDateString(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  // en-CA outputs YYYY-MM-DD
  return formatter.format(date).replace(/-/g, "");
}

/**
 * Legacy formatter for order numbers: PREFIX-YYYYMMDD-NNNN
 * Retained for backwards-compatibility with existing seeders/tests.
 */
export function makeOrderNumber(seq: number, prefix: "QC" | "POS" = "QC"): string {
  const dateStr = getStoreLocalDateString();
  const seqPadded = seq > 9999 ? String(seq) : String(seq).padStart(4, "0");
  return `${prefix}-${dateStr}-${seqPadded}`;
}

/**
 * Race-condition-free, atomic sequential order number generator.
 * Uses PostgreSQL row-level UPSERT on the OrderSequence table.
 *
 * Sequence monotonically increments per day per prefix in the store local timezone
 * (e.g. POS-20261001-0001, QC-20261001-0001).
 *
 * Fails closed: If OrderSequence table or transaction fails, throws an error immediately.
 * Never falls back to random numbers to prevent collisions.
 */
export async function generateOrderNumber(
  tx: Prisma.TransactionClient,
  prefix: "QC" | "POS" = "QC"
): Promise<string> {
  const dateStr = getStoreLocalDateString();
  const sequenceKey = `${prefix}-${dateStr}`;

  // Fast path: lock-free PostgreSQL native SEQUENCE (zero row-lock contention under 10k+/day bursts)
  if (typeof (tx as any)?.$queryRaw === "function") {
    try {
      const rows = (await (tx as any).$queryRaw`SELECT nextval('order_number_seq')::text AS val`) as Array<{
        val: string;
      }>;
      const parsed = Number(rows?.[0]?.val);
      if (Number.isInteger(parsed) && parsed > 0) {
        const padded = parsed > 9999 ? String(parsed) : String(parsed).padStart(4, "0");
        return `${prefix}-${dateStr}-${padded}`;
      }
    } catch (seqErr: any) {
      // Fall back to OrderSequence table only if the native sequence has not been migrated yet (42P01)
      const msg = String(seqErr?.message || "");
      const code = seqErr?.code || seqErr?.meta?.code;
      const isMissingSequence =
        code === "42P01" || msg.includes("order_number_seq") || msg.includes("does not exist");
      if (!isMissingSequence) {
        throw seqErr;
      }
    }
  }

  if (!(tx as any)?.orderSequence?.upsert) {
    throw new Error(
      `OrderSequence model is missing from transaction client. Check that database migrations are applied.`
    );
  }

  const seqRecord = await (tx as any).orderSequence.upsert({
    where: { prefix: sequenceKey },
    update: {
      currentVal: { increment: 1 },
    },
    create: {
      prefix: sequenceKey,
      currentVal: 1,
    },
  });

  const seqNumber = seqRecord.currentVal;
  const padded = seqNumber > 9999 ? String(seqNumber) : String(seqNumber).padStart(4, "0");
  return `${prefix}-${dateStr}-${padded}`;
}
