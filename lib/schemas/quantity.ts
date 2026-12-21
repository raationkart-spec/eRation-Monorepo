import { z } from "zod";

export const orderQuantityFields = {
  quantity: z.number({ error: "Quantity must be a positive integer" })
    .int("Quantity must be a positive integer")
    .positive("Quantity must be a positive integer")
    .max(10_000, "Quantity exceeds maximum allowed limit (10000)").optional(),
  qtyMilli: z.number().int().positive().max(10_000_000).optional(),
};

export function hasOrderQuantity(item: { quantity?: number; qtyMilli?: number }) {
  return item.quantity !== undefined || item.qtyMilli !== undefined;
}
