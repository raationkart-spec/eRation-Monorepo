import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { batchExpiryCutoff } from "@/lib/pos/saleInventory";
import { posEndpoint, PosError, requirePermission } from "@/lib/pos/operations";

export function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return posEndpoint(async actor => {
    requirePermission(actor, "pos.sale");
    const { id } = await params;
    const cutoff = batchExpiryCutoff();
    const product = await db.product.findFirst({
      where: { id, isActive: true, trackBatch: true },
      select: {
        batches: {
          where: { qtyMilli: { gt: 0 }, OR: [{ expiryDate: null }, { expiryDate: { gte: cutoff } }] },
          select: { id: true, batchNo: true, expiryDate: true, mrp: true, qtyMilli: true },
          orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { id: "asc" }],
        },
      },
    });
    if (!product) throw new PosError(404, "Product not found");
    return NextResponse.json(product);
  });
}
