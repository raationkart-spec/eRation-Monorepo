import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import {
  deliverySlotTemplateSchema,
  ensureUpcomingSlots,
  formatSlotDateStr,
  getIstDateStrings,
  parseSlotDate,
} from "@/lib/deliverySlots";
import { logger } from "@/lib/logger";

const putSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("saveTemplate"),
    template: deliverySlotTemplateSchema,
    regenerateUpcoming: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("upsertSlot"),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    startTime: z.string().regex(/^\d{2}:\d{2}$/),
    endTime: z.string().regex(/^\d{2}:\d{2}$/),
    capacity: z.number().int().min(1).max(500),
    isActive: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("deleteSlot"),
    slotId: z.string().trim().min(1).max(64),
  }),
]);

export async function GET() {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;

    await ensureUpcomingSlots(db, 7);
    const dateStrings = getIstDateStrings(7);
    const start = parseSlotDate(dateStrings[0]);
    const end = parseSlotDate(dateStrings[dateStrings.length - 1]);

    const [config, slots] = await Promise.all([
      db.storeConfig.findUnique({
        where: { id: "default" },
        select: { deliverySlotTemplate: true },
      }),
      db.deliverySlot.findMany({
        where: { date: { gte: start, lte: end } },
        orderBy: [{ date: "asc" }, { startTime: "asc" }],
      }),
    ]);

    return NextResponse.json({
      template: config?.deliverySlotTemplate ?? null,
      slots: slots.map((s) => ({
        ...s,
        date: formatSlotDateStr(s.date),
      })),
    });
  } catch (error) {
    logger.error({ err: error }, "GET /api/admin/delivery-slots error");
    return NextResponse.json({ error: "Failed to load admin delivery slots" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;

    const body = await request.json().catch(() => null);
    const parsed = putSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid delivery slot payload" },
        { status: 400 }
      );
    }

    const data = parsed.data;
    if (data.action === "saveTemplate") {
      await db.storeConfig.upsert({
        where: { id: "default" },
        update: { deliverySlotTemplate: data.template },
        create: { id: "default", deliverySlotTemplate: data.template },
      });

      if (data.regenerateUpcoming) {
        const dateStrings = getIstDateStrings(7);
        const dates = dateStrings.map(parseSlotDate);
        // Remove only unbooked future slots so existing orders keep their slot references.
        await db.deliverySlot.deleteMany({
          where: { date: { in: dates }, bookedCount: 0 },
        });
        await ensureUpcomingSlots(db, 7);
      }
    } else if (data.action === "upsertSlot") {
      const dateObj = parseSlotDate(data.date);
      await db.deliverySlot.upsert({
        where: {
          date_startTime_endTime: {
            date: dateObj,
            startTime: data.startTime,
            endTime: data.endTime,
          },
        },
        update: {
          capacity: data.capacity,
          isActive: data.isActive ?? true,
        },
        create: {
          date: dateObj,
          startTime: data.startTime,
          endTime: data.endTime,
          capacity: data.capacity,
          isActive: data.isActive ?? true,
        },
      });
    } else if (data.action === "deleteSlot") {
      const existing = await db.deliverySlot.findUnique({
        where: { id: data.slotId },
        select: { bookedCount: true },
      });
      if (!existing) {
        return NextResponse.json({ error: "Slot not found" }, { status: 404 });
      }
      if (existing.bookedCount > 0) {
        await db.deliverySlot.update({
          where: { id: data.slotId },
          data: { isActive: false },
        });
      } else {
        await db.deliverySlot.delete({ where: { id: data.slotId } });
      }
    }

    const dateStrings = getIstDateStrings(7);
    const start = parseSlotDate(dateStrings[0]);
    const end = parseSlotDate(dateStrings[dateStrings.length - 1]);
    const [config, slots] = await Promise.all([
      db.storeConfig.findUnique({
        where: { id: "default" },
        select: { deliverySlotTemplate: true },
      }),
      db.deliverySlot.findMany({
        where: { date: { gte: start, lte: end } },
        orderBy: [{ date: "asc" }, { startTime: "asc" }],
      }),
    ]);

    return NextResponse.json({
      template: config?.deliverySlotTemplate ?? null,
      slots: slots.map((s) => ({
        ...s,
        date: formatSlotDateStr(s.date),
      })),
    });
  } catch (error) {
    logger.error({ err: error }, "PUT /api/admin/delivery-slots error");
    return NextResponse.json({ error: "Failed to save delivery slots" }, { status: 500 });
  }
}
