import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { returnBatchToSupplier } from "@/lib/expiry/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  qtyMilli: z.number().int().positive().optional(),
  note: z.string().trim().max(200).optional(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ batchId: string }> }
) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;

  try {
    const { batchId } = await context.params;
    const body = await request.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid payload", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const result = await db.$transaction((tx) =>
      returnBatchToSupplier(tx, {
        batchId,
        qtyMilli: parsed.data.qtyMilli,
        note: parsed.data.note,
        actorId: authCheck.user!.id,
      })
    );

    return NextResponse.json(result);
  } catch (error: any) {
    const message = error?.message || "Failed to return batch to supplier";
    const status = message.includes("not found") ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
