import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { withLegacyStockThreshold } from "@/lib/inventory/quantity";

/** Full admin view of one product, including cost fields and barcodes. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  const { id } = await params;
  const product = await db.product.findUnique({ where: { id }, include: { barcodes: { orderBy: { code: "asc" } } } });
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });
  const { barcodes, ...rest } = product;
  return NextResponse.json({ product: withLegacyStockThreshold(rest), barcodes });
}
