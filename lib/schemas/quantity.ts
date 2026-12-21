import { z } from "zod";

// `quantity` is whole units for packed items. Loose items send integer `qtyMilli`
// (0.250 kg = 250); clients may also send a fractional `quantity` for display,
// which is ignored whenever `qtyMilli` is present.
export const orderQuantityFields = {
  quantity: z.number({ error: "Quantity must be a positive integer" })
    .positive("Quantity must be a positive integer")
    .max(10_000, "Quantity exceeds maximum allowed limit (10000)").optional(),
  qtyMilli: z.number().int().positive().max(10_000_000).optional(),
};

export function hasOrderQuantity(item: { quantity?: number; qtyMilli?: number }) {
  if (item.qtyMilli !== undefined) return true;
  return item.quantity !== undefined && Number.isInteger(item.quantity);
}
