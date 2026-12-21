import { NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { buildItemMasterWorkbook } from "@/lib/inventory/export";

export const maxDuration = 60;

export async function GET() {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  const products = await db.product.findMany({
    orderBy: { name: "asc" },
    include: { category: { select: { name: true } }, preferredSupplier: { select: { name: true } }, barcodes: { select: { code: true } } },
  });
  const buffer = buildItemMasterWorkbook(products.map((p) => ({
    ...p, category: p.category.name, supplier: p.preferredSupplier?.name ?? null,
    extraBarcodes: p.barcodes.map((b) => b.code).filter((c) => c !== p.itemCode),
  })));
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="item-master-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    },
  });
}
