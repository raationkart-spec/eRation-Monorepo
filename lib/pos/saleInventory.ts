import type { Batch, Product, ProductBarcode } from "@prisma/client";
import type { z } from "zod";
import type { posSaleSchema } from "@/lib/schemas/pos";
import { computeLine } from "@/lib/billing/totals";
import { InsufficientStockError } from "@/lib/inventory/concurrency";
import { getStoreLocalDateString } from "@/lib/orderNumber";
import { INT_MAX, PosError, type Tx } from "./operations";

type SaleLine = z.infer<typeof posSaleSchema>["lines"][number];
type Allocation = { batchId: string | null; qtyMilli: number };
type SaleProduct = Product & { barcodes: ProductBarcode[]; batches: Batch[] };

export async function lockProducts(tx: Tx, ids: string[]) {
  await tx.$queryRaw`
    SELECT id FROM "Product" WHERE id = ANY(${ids}::text[]) ORDER BY id COLLATE "C" FOR UPDATE
  `;
}

export function batchExpiryCutoff() {
  const today = getStoreLocalDateString();
  return new Date(`${today.slice(0, 4)}-${today.slice(4, 6)}-${today.slice(6, 8)}T00:00:00Z`);
}

export async function prepareSaleLines(
  tx: Tx,
  inputs: SaleLine[],
  storeId: string,
  options: { allowNegativeStock?: boolean } = {},
) {
  const ids = [...new Set(inputs.map(line => line.productId))];
  await lockProducts(tx, ids);
  const expiryCutoff = batchExpiryCutoff();
  await tx.$queryRaw`
    SELECT id FROM "Batch" WHERE "productId" = ANY(${ids}::text[]) ORDER BY id COLLATE "C" FOR UPDATE
  `;
  const products = await tx.product.findMany({
    where: { id: { in: ids }, storeId, isActive: true },
    include: { barcodes: true, batches: { orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { id: "asc" }] } },
  });
  const byId = new Map(products.map(p => [p.id, p]));
  return inputs.map(input => {
    const product = byId.get(input.productId);
    if (!product) throw new PosError(400, "Product is inactive or unavailable in this store");
    return prepareLine(product, input, expiryCutoff, Boolean(options.allowNegativeStock));
  });
}

function prepareLine(product: SaleProduct, input: SaleLine, expiryCutoff: Date, allowNegativeStock: boolean) {
  const { qtyMilli, barcodeId, batchId } = input;
  const barcode = product.barcodes.find(b => b.id === barcodeId);
  if (barcodeId && !barcode) throw new PosError(400, "Barcode does not belong to this product");
  const step = product.isLoose ? product.qtyStepMilli : 1000;
  if (step < 1 || qtyMilli % step !== 0 ||
      (barcode && barcode.unitMultiplierMilli !== 1000 && qtyMilli % barcode.unitMultiplierMilli !== 0)) {
    throw new PosError(400, "Quantity does not match the product step or barcode pack size");
  }
  let wentNegative = false;
  if (product.stockMilli < qtyMilli) {
    if (!allowNegativeStock) {
      throw new InsufficientStockError(product.name, product.id, product.stockMilli, qtyMilli);
    }
    wentNegative = true;
  }
  product.stockMilli -= qtyMilli;

  const allocations: Allocation[] = [];
  let mrp = product.mrp;
  if (product.trackBatch) {
    const eligible = product.batches.filter(b => !b.expiryDate || b.expiryDate >= expiryCutoff);
    const candidates = batchId ? eligible.filter(b => b.id === batchId) : eligible;
    if (batchId && !candidates.length) throw new PosError(409, "Selected batch is expired or unavailable");
    let left = qtyMilli;
    for (const batch of candidates) {
      const take = Math.min(left, batch.qtyMilli);
      if (take <= 0) continue;
      allocations.push({ batchId: batch.id, qtyMilli: take });
      batch.qtyMilli -= take;
      mrp = allocations.length === 1 ? batch.mrp : Math.min(mrp, batch.mrp);
      left -= take;
      if (!left) break;
    }
    if (left) {
      if (!allowNegativeStock) throw new PosError(409, "Insufficient unexpired batch stock");
      wentNegative = true;
      if (allocations.length > 0 && candidates[0]) {
        allocations[0].qtyMilli += left;
        candidates[0].qtyMilli -= left;
      } else {
        allocations.push({ batchId: null, qtyMilli: left });
      }
    }
  } else {
    if (batchId) throw new PosError(400, "Product does not track batches");
    allocations.push({ batchId: null, qtyMilli });
  }

  const pricePerQtyMilli = barcode?.unitMultiplierMilli ?? 1000;
  let catalog = { unitPrice: Math.min(product.price, mrp), pricePerQtyMilli: 1000 };
  if (barcode?.priceOverride != null) {
    const belowMrp = BigInt(barcode.priceOverride) * 1000n <= BigInt(mrp) * BigInt(pricePerQtyMilli);
    catalog = belowMrp ? { unitPrice: barcode.priceOverride, pricePerQtyMilli }
      : { unitPrice: mrp, pricePerQtyMilli: 1000 };
  }
  const billing = input.unitPrice === undefined ? catalog : { unitPrice: input.unitPrice, pricePerQtyMilli: 1000 };
  const unitPrice = Math.round(billing.unitPrice * 1000 / billing.pricePerQtyMilli);
  if (unitPrice > mrp || unitPrice > INT_MAX) throw new PosError(400, "Unit price cannot exceed MRP");
  const overridden = BigInt(billing.unitPrice) * BigInt(catalog.pricePerQtyMilli) !==
    BigInt(catalog.unitPrice) * BigInt(billing.pricePerQtyMilli);
  const overrideDiscount = Math.max(0, computeLine({ ...catalog, qtyMilli }).gross -
    computeLine({ ...billing, qtyMilli }).gross);

  return { ...input, product, catalog, billing, unitPrice, mrp, allocations, overrideDiscount, overridden, wentNegative };
}
