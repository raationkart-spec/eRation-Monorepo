import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { posEndpoint, PosError, requirePermission } from "@/lib/pos/operations";

export function GET(request: NextRequest) {
  return posEndpoint(async actor => {
    requirePermission(actor, "pos.return");
    const q = request.nextUrl.searchParams.get("q")?.trim();
    if (!q || q.length > 100) throw new PosError(400, "Supply a search query up to 100 characters");
    const query = q.replace(/[\\%_]/g, "\\$&");
    const matches = await db.order.findMany({
      where: { channel: "POS", type: "SALE", OR: [
        { id: q },
        { invoiceNumber: { contains: query, mode: "insensitive" } },
        { orderNumber: { contains: query, mode: "insensitive" } },
        { customerPhone: { contains: query } },
        { customerName: { contains: query, mode: "insensitive" } },
        { party: { OR: [{ phone: { contains: query } }, { name: { contains: query, mode: "insensitive" } }] } },
      ] },
      take: 20, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true, orderNumber: true, invoiceNumber: true, status: true, createdAt: true, partyId: true,
        customerName: true, customerPhone: true, total: true,
        items: { select: { id: true, name: true, qtyMilli: true, returnedQtyMilli: true, unit: true,
          uom: true, qtyStepMilli: true, price: true, subtotal: true, discount: true, billDiscount: true, netAtSale: true, batchId: true } },
      },
    });
    return NextResponse.json({ invoices: matches });
  });
}
