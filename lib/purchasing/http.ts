import { NextResponse } from "next/server";
import { z } from "zod";
import { PurchaseError } from "./service";

const paise = z.number().int().min(0).max(2_147_483_647);
const milli = z.number().int().min(0).max(2_147_483_647);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const account = z.enum(["CASH_DRAWER", "UPI", "BANK", "OWNER"]);

export const purchaseBody = z.object({
  supplierId: z.string().min(1),
  billNo: z.string().trim().min(1).max(60),
  billDate: day,
  items: z.array(z.object({
    productId: z.string().min(1),
    qtyMilli: milli.refine((n) => n > 0, "Quantity must be positive"),
    freeQtyMilli: milli.optional(),
    rate: paise,
    discountBp: z.number().int().min(0).max(10_000).optional(),
    mrp: paise.nullish(),
    batchNo: z.string().trim().max(60).nullish(),
    mfgDate: day.nullish(),
    expiryDate: day.nullish(),
  })).min(1).max(500),
  discount: paise.optional(),
  otherCharges: paise.optional(),
  roundOff: z.number().int().min(-100_000).max(100_000).optional(),
  payNow: paise.optional(),
  payAccount: account.nullish(),
  billPhotoUrl: z.string().max(2048).nullish(),
  note: z.string().trim().max(500).nullish(),
});

export const postBody = z.object({
  payNow: paise.optional(),
  payAccount: account.optional(),
  expectedTotal: paise.optional(),
}).default({});

export const returnBody = z.object({
  items: z.array(z.object({
    purchaseItemId: z.string().min(1),
    qtyMilli: milli,
    freeQtyMilli: milli.optional(),
    rate: paise.optional(),
  })).min(1),
  refund: paise.optional(),
  refundAccount: account.optional(),
  note: z.string().trim().max(500).nullish(),
});

export function purchaseError(error: unknown) {
  if (error instanceof PurchaseError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    return NextResponse.json({ error: `${issue?.path.join(".") || "input"}: ${issue?.message ?? "invalid"}` }, { status: 400 });
  }
  if (error instanceof RangeError) return NextResponse.json({ error: error.message }, { status: 400 });
  console.error("purchases api error:", error);
  return NextResponse.json({ error: "Request failed" }, { status: 500 });
}
