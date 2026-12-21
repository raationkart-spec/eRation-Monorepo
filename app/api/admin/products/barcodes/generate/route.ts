import { randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { internalEan13 } from "@/lib/inventory/ean13";

/** Returns an unused internal EAN-13 (prefix 200-299). Does not save it. */
export async function POST() {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = internalEan13(randomInt(0, 1_000_000_000), randomInt(200, 300));
    const taken = await db.productBarcode.findUnique({ where: { code }, select: { id: true } })
      ?? await db.product.findFirst({ where: { OR: [{ barcode: code }, { itemCode: code }] }, select: { id: true } });
    if (!taken) return NextResponse.json({ code });
  }
  return NextResponse.json({ error: "Could not generate a free barcode" }, { status: 503 });
}
