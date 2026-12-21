import { z } from "zod";
import { hasOrderQuantity, orderQuantityFields } from "./quantity";
import { POS_LIMITS } from "@/lib/pos/payload";

const paise = z.number().int().min(0).max(2_147_483_647);

export const posOrderSchema = z.object({
  idempotencyKey: z.string().optional(),
  items: z.array(z.object({
    productId: z.string().trim().min(1, "Invalid product ID"),
    ...orderQuantityFields,
  }).refine(hasOrderQuantity, "Quantity must be a positive integer")).min(1, "Order must contain at least one item").max(POS_LIMITS.MAX_CART_LINES, "Order cannot exceed 100 cart lines"),
  payment: z.object({
    method: z.string().default("CASH").transform((value) => value.toUpperCase())
      .pipe(z.enum(["CASH", "UPI", "CARD", "OTHER"])),
    tendered: paise.optional(),
    reference: z.string().nullish(),
  }).superRefine((payment, ctx) => {
    if (payment.method === "CASH" && payment.tendered === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["tendered"],
        message: "CASH payment requires a tendered amount in paise",
      });
    }
  }),
  customer: z.object({
    name: z.string().nullish(),
    phone: z.string().nullish(),
  }).nullish(),
  notes: z.string().nullish(),
});
