import { NextResponse } from "next/server";
import { z } from "zod";
import { PartyError } from "./service";

const paise = z.number().int().min(-2_147_483_647).max(2_147_483_647);

export const partyBody = z.object({
  type: z.enum(["CUSTOMER", "SUPPLIER", "BOTH"]),
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(20).nullish(),
  address: z.string().trim().max(300).nullish(),
  creditLimit: z.number().int().min(0).max(2_147_483_647).nullish(),
  openingBalance: paise.optional(),
});

export const paymentBody = z.object({
  amount: z.number().int().positive().max(2_147_483_647),
  method: z.enum(["CASH", "UPI", "CHEQUE", "BANK"]),
  note: z.string().trim().max(240).nullish(),
  reference: z.string().trim().max(80).nullish(),
  clientRef: z.string().trim().min(8).max(80).nullish(),
});

export function partyError(error: unknown) {
  if (error instanceof PartyError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof z.ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }
  const e = error as { code?: string; message?: string };
  if (e.code === "P2002") return NextResponse.json({ error: "A party with this phone already exists" }, { status: 409 });
  if (e.message === "Party credit limit exceeded") return NextResponse.json({ error: e.message }, { status: 409 });
  console.error("parties api error:", error);
  return NextResponse.json({ error: "Request failed" }, { status: 500 });
}
