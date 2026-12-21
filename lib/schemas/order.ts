import { z } from "zod";

const trimmed = (max: number, msg: string) => z.string({ error: msg }).trim().min(1, msg).max(max);

export const orderItemSchema = z.object({
  productId: trimmed(64, "Invalid product ID"),
  quantity: z
    .number({ error: "Quantity must be a positive integer" })
    .int("Quantity must be a positive integer")
    .positive("Quantity must be a positive integer")
    .max(10_000, "Quantity exceeds maximum allowed limit (10000)"),
  dealId: z.string().trim().max(64).optional().nullable(),
});
// name/unit/emoji/price/etc. sent by clients are stripped (zod object default) and read from DB.

export const orderAddressSchema = z.object({
  line1: trimmed(200, "Address and customer details are required"),
  line2: z.string().trim().max(200).optional().nullable(),
  city: z.string().trim().max(80).optional().nullable(),
  state: z.string().trim().max(80).optional().nullable(),
  pincode: trimmed(10, "Pincode is required"),
}, { error: "Address and customer details are required" });

export const createOrderSchema = z.object({
  items: z
    .array(orderItemSchema, { error: "Order must contain at least one item" })
    .min(1, "Order must contain at least one item")
    .max(100, "Order cannot exceed 100 cart lines"),
  address: orderAddressSchema,
  paymentMethod: z.string().trim().max(20).optional().nullable(),
  customerName: trimmed(100, "Address and customer details are required"),
  customerPhone: trimmed(20, "Address and customer details are required"),
  customerEmail: z.string().trim().max(200).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  couponCode: z.string().trim().max(40).optional().nullable(),
  tokensToRedeem: z.coerce.number().finite().optional(),
  channel: z.enum(["ONLINE_WEB", "ONLINE_MOBILE"]).optional(),
  idempotencyKey: z.string().max(200).optional().nullable(),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

const PAYMENT_METHODS = ["COD", "RAZORPAY", "UPI", "CASH", "CARD", "OTHER"] as const;
export type PaymentMethodValue = (typeof PAYMENT_METHODS)[number];

/** Uppercases/validates; returns null for unknown values. */
export function normalizePaymentMethod(raw: unknown): PaymentMethodValue | null {
  const v = String(raw ?? "COD").trim().toUpperCase() || "COD";
  return (PAYMENT_METHODS as readonly string[]).includes(v) ? (v as PaymentMethodValue) : null;
}
