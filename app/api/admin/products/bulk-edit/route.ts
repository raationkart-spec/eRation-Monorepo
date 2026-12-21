import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { revalidateCatalog } from "@/lib/catalogCache";

const paise = z.number().int().min(0).max(2_147_483_647);
const change = z.object({
  id: z.string().min(1),
  price: paise.optional(),
  mrp: paise.optional(),
  costPrice: paise.nullable().optional(),
  reorderLevelMilli: z.number().int().min(0).max(2_147_483_647).nullable().optional(),
  rackLocation: z.string().trim().max(60).nullable().optional(),
});
const body = z.object({ changes: z.array(change).min(1).max(500) });
const FIELDS = ["price", "mrp", "costPrice", "reorderLevelMilli", "rackLocation"] as const;

/** Saves a grid diff; one AuditLog row per product changed. Stock is never touched here. */
export async function PATCH(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { changes } = body.parse(await request.json());
    const actorId = authCheck.user!.id;
    const result = await db.$transaction(async (tx) => {
      let updated = 0;
      const missing: string[] = [];
      for (const c of changes) {
        const before = await tx.product.findUnique({
          where: { id: c.id }, select: { id: true, price: true, mrp: true, costPrice: true, reorderLevelMilli: true, rackLocation: true },
        });
        if (!before) { missing.push(c.id); continue; }
        const data: Record<string, unknown> = {};
        const from: Record<string, unknown> = {};
        for (const f of FIELDS) {
          if (c[f] !== undefined && c[f] !== before[f]) { data[f] = c[f]; from[f] = before[f]; }
        }
        if ((data.price ?? before.price) > (data.mrp ?? before.mrp)) {
          throw new RangeError("Selling price cannot be higher than MRP");
        }
        if (!Object.keys(data).length) continue;
        await tx.product.update({ where: { id: c.id }, data });
        await tx.auditLog.create({
          data: { actorId, action: "PRODUCT_BULK_EDIT", entity: "Product", entityId: c.id, before: from as never, after: data as never },
        });
        updated++;
      }
      return { updated, missing };
    }, { timeout: 60_000, maxWait: 10_000 });
    revalidateCatalog();
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof RangeError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    console.error("bulk-edit error:", error);
    return NextResponse.json({ error: "Failed to save changes" }, { status: 500 });
  }
}
