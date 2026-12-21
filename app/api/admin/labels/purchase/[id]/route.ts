import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;

  try {
    const { id } = await context.params;
    const clean = id.trim();
    const purchase = await db.purchase.findFirst({
      where: {
        OR: [{ id: clean }, { docNumber: clean }, { billNo: clean }],
      },
      include: {
        supplier: { select: { name: true } },
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                mrp: true,
                price: true,
                unit: true,
                barcode: true,
                barcodes: { take: 1, select: { code: true } },
              },
            },
          },
        },
      },
    });

    if (!purchase) {
      return NextResponse.json(
        { error: `Purchase bill "${clean}" not found` },
        { status: 404 }
      );
    }

    const items = purchase.items.map((item) => ({
      productId: item.product.id,
      name: item.product.name,
      mrpPaise: item.mrp ?? item.product.mrp,
      pricePaise: item.product.price,
      unit: item.product.unit,
      barcode: item.product.barcodes[0]?.code || item.product.barcode || "",
      qty: Math.max(
        1,
        Math.round((item.qtyMilli + item.freeQtyMilli) / 1000)
      ),
    }));

    return NextResponse.json({
      purchase: {
        id: purchase.id,
        billNo: purchase.billNo,
        docNumber: purchase.docNumber,
        supplierName: purchase.supplier.name,
      },
      items,
    });
  } catch (error) {
    console.error("GET /api/admin/labels/purchase/[id] error:", error);
    return NextResponse.json(
      { error: "Failed to load purchase bill items" },
      { status: 500 }
    );
  }
}
