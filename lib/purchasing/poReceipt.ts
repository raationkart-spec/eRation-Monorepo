import type { Prisma } from "@prisma/client";

/**
 * Recomputes receivedQtyMilli on every PO line from the POSTED purchases linked to the PO,
 * then derives the PO status. Idempotent; call after posting or cancelling a linked purchase.
 */
export async function syncPurchaseOrderReceipt(tx: Prisma.TransactionClient, purchaseOrderId: string) {
  const po = await tx.purchaseOrder.findUnique({ where: { id: purchaseOrderId }, include: { items: true } });
  if (!po || po.status === "CANCELLED") return null;
  const received = await tx.purchaseItem.groupBy({
    by: ["productId"],
    where: { purchase: { purchaseOrderId, status: "POSTED" } },
    _sum: { qtyMilli: true },
  });
  const byProduct = new Map(received.map((r) => [r.productId, r._sum.qtyMilli ?? 0]));
  let anyReceived = false;
  let allReceived = po.items.length > 0;
  for (const item of po.items) {
    const qty = byProduct.get(item.productId) ?? 0;
    if (qty !== item.receivedQtyMilli) {
      await tx.purchaseOrderItem.update({ where: { id: item.id }, data: { receivedQtyMilli: qty } });
    }
    if (qty > 0) anyReceived = true;
    if (qty < item.qtyMilli) allReceived = false;
  }
  const status = allReceived ? "RECEIVED" : anyReceived ? "PARTIAL" : po.status === "DRAFT" ? "DRAFT" : "SENT";
  if (status !== po.status) await tx.purchaseOrder.update({ where: { id: po.id }, data: { status } });
  return status;
}
