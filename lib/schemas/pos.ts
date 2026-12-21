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

const id = z.string().trim().min(1).max(128);
const qtyMilli = z.number().int().positive().max(POS_LIMITS.MAX_ITEM_QUANTITY * 1000);
const amount = paise.min(1);
const discount = z.discriminatedUnion("type", [
  z.object({ type: z.literal("PCT"), bps: z.number().int().min(0).max(10000) }),
  z.object({ type: z.literal("FLAT"), amount: paise }),
]);
const reason = z.string().trim().min(1).max(200);
const note = z.string().trim().max(200);
export const pinSchema = z.string().regex(/^\d{4,6}$/, "PIN must contain 4–6 digits");
const approval = z.object({ approverId: id, pin: pinSchema });
export const shiftRef = z.object({ shiftId: id, terminalId: id });

export const offlineIdentity = z.object({
  cashierId: id,
  offlineGrant: z.string().regex(/^\d+\.[A-Za-z0-9_-]{43}$/),
});

export const posSaleSchema = shiftRef.extend({
  idempotencyKey: z.string().optional(),
  partyId: id.optional(),
  approval: approval.optional(),
  lines: z.array(z.object({
    productId: id,
    barcodeId: id.optional(),
    batchId: id.optional(),
    qtyMilli,
    unitPrice: paise.optional(),
    lineDiscount: discount.optional(),
  })).min(1).max(POS_LIMITS.MAX_CART_LINES),
  billDiscount: discount.optional(),
  payments: z.array(z.object({
    method: z.enum(["CASH", "UPI", "CARD", "CREDIT"]),
    amount,
    tenderedAmount: paise.optional(),
    reference: z.string().trim().max(80).optional(),
  }).refine(p => p.method === "CASH" ? p.tenderedAmount !== undefined : p.tenderedAmount === undefined,
    "Only CASH requires a tenderedAmount")).max(20),
  notes: note.optional(),
  shortChangeWriteOff: paise.optional(),
  cashierId: offlineIdentity.shape.cashierId.optional(),
  offlineGrant: offlineIdentity.shape.offlineGrant.optional(),
  isOffline: z.boolean().optional(),
  offlineInvoiceNumber: z.string().trim().min(1).max(64).optional(),
  createdAtClient: z
    .string()
    .trim()
    .refine((v) => !Number.isNaN(Date.parse(v)), "createdAtClient must be a valid ISO timestamp")
    .optional(),
}).superRefine((data, ctx) => {
  if (data.isOffline && !data.offlineInvoiceNumber) {
    ctx.addIssue({
      code: "custom",
      path: ["offlineInvoiceNumber"],
      message: "offlineInvoiceNumber is required for offline sales",
    });
  }
  if (data.isOffline && !data.createdAtClient) {
    ctx.addIssue({
      code: "custom",
      path: ["createdAtClient"],
      message: "createdAtClient is required for offline sales",
    });
  }
});

export const posReturnSchema = shiftRef.extend({
  invoiceNumber: id.optional(),
  orderId: id.optional(),
  lines: z.array(z.object({ orderItemId: id, qtyMilli, damaged: z.boolean().default(false) })).min(1).max(100),
  refundMethod: z.enum(["CASH", "UPI", "CREDIT"]),
  reason: note.optional(),
}).refine(v => Boolean(v.invoiceNumber) !== Boolean(v.orderId), "Provide one invoiceNumber or orderId");

export const posVoidSchema = z.object({ reason, approval: approval.optional() });

const denominations = z.array(z.object({ denom: z.number().int().positive().max(2000), count: paise })).max(20);
export const openShiftSchema = z.object({ terminalId: id, openingFloat: paise, denominations: denominations.optional() });
export const closeShiftSchema = shiftRef.extend({ countedCash: denominations });

export const cashMovementTypes = ["PETTY_PAYOUT", "CASH_IN", "EXPENSE", "BANK_DEPOSIT", "OWNER_WITHDRAWAL"] as const;
export const cashMovementSchema = shiftRef.extend({
  idempotencyKey: z.string().optional(),
  type: z.enum(cashMovementTypes),
  amount,
  category: z.string().trim().min(1).max(80).optional(),
  paidTo: z.string().trim().max(100).optional(),
  note: note.optional(),
  attachmentUrl: z.url().max(2048).refine(v => /^https?:\/\//i.test(v)).optional(),
  approverId: id.optional(),
  pin: pinSchema.optional(),
  cashierId: offlineIdentity.shape.cashierId.optional(),
  offlineGrant: offlineIdentity.shape.offlineGrant.optional(),
  isOffline: z.boolean().optional(),
  createdAtClient: z
    .string()
    .datetime()
    .refine((value) => Date.parse(value) <= Date.now() + 5 * 60_000, "Client timestamp cannot be in the future")
    .optional(),
});
export const reverseCashSchema = shiftRef.extend({ reason });
export const pairTerminalSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().trim().min(1).max(80), storeId: id.default("main") }),
  z.object({ action: z.literal("exchange"), code: z.string().regex(/^[0-9a-f]{32}$/), deviceFingerprint: id }),
]);
export const verifyPinSchema = z.object({ userId: id, pin: pinSchema });
