import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { purchaseOrderPdf } from "@/lib/purchasing/poPdf";
import { purchaseError } from "@/lib/purchasing/http";

export const runtime = "nodejs";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const po = await db.purchaseOrder.findUnique({
      where: { id },
      include: { supplier: true, items: { include: { product: { select: { name: true, unit: true } } }, orderBy: { id: "asc" } } },
    });
    if (!po) return NextResponse.json({ error: "Purchase order not found" }, { status: 404 });
    const config = await db.storeConfig.findUnique({ where: { id: "default" }, select: { storeName: true } });
    const pdf = await purchaseOrderPdf({
      storeName: config?.storeName ?? "Store", docNumber: po.docNumber, createdAt: po.createdAt, expectedDate: po.expectedDate,
      notes: po.notes, supplier: { name: po.supplier.name, phone: po.supplier.phone, address: po.supplier.address },
      items: po.items.map((i) => ({ name: i.product.name, unit: i.product.unit, qtyMilli: i.qtyMilli, rate: i.rate })),
    });
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${po.docNumber.replace(/[^A-Za-z0-9-]+/g, "-")}.pdf"`,
      },
    });
  } catch (error) {
    return purchaseError(error);
  }
}
