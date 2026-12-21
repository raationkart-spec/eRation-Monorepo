import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

export const templateSlotSchema = z.object({
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "Time must be HH:MM"),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, "Time must be HH:MM"),
  capacity: z.number().int().min(1).max(500),
  isActive: z.boolean().optional(),
});

export const deliverySlotTemplateSchema = z.object({
  weekdays: z.record(z.enum(["0", "1", "2", "3", "4", "5", "6"]), z.array(templateSlotSchema).max(24)),
});

export type DeliverySlotTemplate = z.infer<typeof deliverySlotTemplateSchema>;

export class DeliverySlotFullError extends Error {
  constructor(message = "Selected delivery slot is full. Please choose another slot or ASAP.") {
    super(message);
    this.name = "DeliverySlotFullError";
  }
}

export class DeliverySlotUnavailableError extends Error {
  constructor(message = "Selected delivery slot is unavailable.") {
    super(message);
    this.name = "DeliverySlotUnavailableError";
  }
}

/** Returns YYYY-MM-DD strings in Asia/Kolkata starting from today. */
export function getIstDateStrings(days = 3, baseDate = new Date()): string[] {
  const istNow = new Date(baseDate.getTime() + 330 * 60 * 1000);
  const out: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(istNow.getTime() + i * 24 * 60 * 60 * 1000);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

export function parseSlotDate(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

export function formatSlotDateStr(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Materializes DeliverySlot rows from StoreConfig.deliverySlotTemplate for any
 * upcoming day that does not yet have explicit slot rows (per-day overrides).
 */
export async function ensureUpcomingSlots(
  db: PrismaClient | Prisma.TransactionClient,
  days = 3
): Promise<void> {
  const dateStrings = getIstDateStrings(days);
  const dates = dateStrings.map(parseSlotDate);

  const [config, existing] = await Promise.all([
    db.storeConfig.findUnique({
      where: { id: "default" },
      select: { deliverySlotTemplate: true },
    }),
    db.deliverySlot.findMany({
      where: { date: { in: dates } },
      select: { date: true },
    }),
  ]);

  const parsedTemplate = deliverySlotTemplateSchema.safeParse(config?.deliverySlotTemplate);
  if (!parsedTemplate.success) return;

  const populatedDates = new Set(existing.map((s) => formatSlotDateStr(s.date)));
  const rowsToCreate: {
    date: Date;
    startTime: string;
    endTime: string;
    capacity: number;
    isActive: boolean;
  }[] = [];

  for (const dateStr of dateStrings) {
    if (populatedDates.has(dateStr)) continue;
    const dateObj = parseSlotDate(dateStr);
    const weekdayKey = String(dateObj.getUTCDay()) as keyof DeliverySlotTemplate["weekdays"];
    const dayTemplate = parsedTemplate.data.weekdays[weekdayKey] ?? [];
    for (const slot of dayTemplate) {
      if (slot.isActive === false) continue;
      rowsToCreate.push({
        date: dateObj,
        startTime: slot.startTime,
        endTime: slot.endTime,
        capacity: slot.capacity,
        isActive: true,
      });
    }
  }

  if (rowsToCreate.length > 0) {
    await db.deliverySlot.createMany({
      data: rowsToCreate,
      skipDuplicates: true,
    });
  }
}

export async function getAvailableDeliverySlots(
  db: PrismaClient | Prisma.TransactionClient,
  days = 3
) {
  await ensureUpcomingSlots(db, days);
  const dateStrings = getIstDateStrings(days);
  const start = parseSlotDate(dateStrings[0]);
  const end = parseSlotDate(dateStrings[dateStrings.length - 1]);

  const slots = await db.deliverySlot.findMany({
    where: {
      date: { gte: start, lte: end },
      isActive: true,
    },
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
  });

  return slots
    .filter((s) => s.bookedCount < s.capacity)
    .map((s) => ({
      id: s.id,
      date: formatSlotDateStr(s.date),
      startTime: s.startTime,
      endTime: s.endTime,
      capacity: s.capacity,
      bookedCount: s.bookedCount,
      availableCount: Math.max(0, s.capacity - s.bookedCount),
      isActive: s.isActive,
    }));
}

/**
 * Atomically increments DeliverySlot.bookedCount inside an order transaction
 * only if isActive=true and bookedCount < capacity.
 */
export async function bookDeliverySlotAtomic(
  tx: Prisma.TransactionClient,
  slotId: string
): Promise<void> {
  const updated = await tx.$executeRaw`
    UPDATE "DeliverySlot"
    SET "bookedCount" = "bookedCount" + 1, "updatedAt" = now()
    WHERE "id" = ${slotId}
      AND "isActive" = true
      AND "bookedCount" < "capacity"
  `;
  if (Number(updated) === 1) return;

  const existing = await tx.deliverySlot.findUnique({
    where: { id: slotId },
    select: { id: true, isActive: true, bookedCount: true, capacity: true },
  });
  if (!existing || !existing.isActive) {
    throw new DeliverySlotUnavailableError();
  }
  throw new DeliverySlotFullError();
}

/** Atomically decrements DeliverySlot.bookedCount on order cancellation. */
export async function releaseDeliverySlotAtomic(
  tx: Prisma.TransactionClient,
  slotId: string
): Promise<void> {
  await tx.$executeRaw`
    UPDATE "DeliverySlot"
    SET "bookedCount" = GREATEST(0, "bookedCount" - 1), "updatedAt" = now()
    WHERE "id" = ${slotId}
  `;
}
