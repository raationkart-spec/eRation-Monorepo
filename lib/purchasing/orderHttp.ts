import { z } from "zod";

const milli = z.number().int().min(1).max(2_147_483_647);
const paise = z.number().int().min(0).max(2_147_483_647);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const line = z.object({ productId: z.string().min(1), qtyMilli: milli, rate: paise.optional() });

export const poBody = z.object({
  supplierId: z.string().min(1),
  expectedDate: day.nullish(),
  notes: z.string().trim().max(500).nullish(),
  items: z.array(line).min(1).max(500),
});

export const fromSuggestionsBody = z.object({
  groups: z.array(z.object({ supplierId: z.string().min(1), items: z.array(line).min(1).max(500) })).min(1).max(50),
});

export const poStatusBody = z.object({ status: z.enum(["SENT", "CANCELLED"]) });

export const poReceiveBody = z.object({
  billNo: z.string().trim().max(60).optional(),
  billDate: day.optional(),
}).default({});
