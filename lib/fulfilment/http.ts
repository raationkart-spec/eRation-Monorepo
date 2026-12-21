import { NextResponse } from "next/server";
import { z } from "zod";
import { FulfilmentError } from "./errors";

export function fulfilmentError(error: unknown) {
  if (error instanceof FulfilmentError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    return NextResponse.json({ error: `${issue?.path.join(".") || "input"}: ${issue?.message ?? "invalid"}` }, { status: 400 });
  }
  if (error instanceof RangeError) return NextResponse.json({ error: error.message }, { status: 400 });
  console.error("fulfilment api error:", error);
  return NextResponse.json({ error: "Request failed" }, { status: 500 });
}

export const scanBody = z.object({ code: z.string().trim().min(1).max(100), weightMilli: z.number().int().min(1).max(10_000_000).optional() });
export const unavailableBody = z.object({
  itemId: z.string().min(1),
  availableQtyMilli: z.number().int().min(0).max(10_000_000),
  note: z.string().trim().max(200).optional(),
});
export const assignBody = z.object({ riderId: z.string().min(1), dispatch: z.boolean().optional() });
export const depositBody = z.object({ amount: z.number().int().min(1).max(2_147_483_647), shiftId: z.string().min(1).optional() });
export const deliverBody = z.object({ method: z.enum(["CASH", "UPI"]), reference: z.string().trim().max(60).nullish() });
