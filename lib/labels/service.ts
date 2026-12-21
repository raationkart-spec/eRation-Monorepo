import type { PrismaClient } from "@prisma/client";
import {
  generateInternalEan13,
  isValidEan13,
  resolveSymbology,
} from "@/lib/inventory/barcode";

export interface LabelProductInfo {
  productId: string;
  name: string;
  mrpPaise: number;
  pricePaise: number;
  barcode: string;
  symbology: "EAN13" | "CODE128";
  unit: string;
}

/**
 * Resolves a barcode for each requested product ID.
 * Products without any barcode get an auto-generated internal EAN-13 (prefix 200-299)
 * persisted to ProductBarcode (and mirrored to Product.barcode if empty).
 */
export async function ensureProductBarcodes(
  db: PrismaClient,
  productIds: string[]
): Promise<Map<string, LabelProductInfo>> {
  const uniqueIds = Array.from(new Set(productIds.filter(Boolean)));
  const products = await db.product.findMany({
    where: { id: { in: uniqueIds } },
    select: {
      id: true,
      name: true,
      mrp: true,
      price: true,
      unit: true,
      barcode: true,
      barcodes: {
        take: 1,
        select: { code: true },
      },
    },
  });

  const result = new Map<string, LabelProductInfo>();

  for (const p of products) {
    let code = p.barcodes[0]?.code || p.barcode?.trim() || "";

    if (!code) {
      // Auto-generate internal EAN-13 (200..299) and persist to ProductBarcode
      for (let attempt = 0; attempt < 5; attempt++) {
        const prefix = 200 + (attempt * 17) % 100;
        const candidate = generateInternalEan13(prefix);
        try {
          await db.$transaction(async (tx) => {
            await tx.productBarcode.create({
              data: {
                productId: p.id,
                code: candidate,
                unitMultiplierMilli: 1000,
              },
            });
            await tx.product.updateMany({
              where: { id: p.id, barcode: null },
              data: {
                barcode: candidate,
                barcodeSymbology: "EAN13",
              },
            });
          });
          code = candidate;
          break;
        } catch (err: any) {
          if (err?.code === "P2002" && attempt < 4) {
            continue;
          }
          throw err;
        }
      }
    }

    const sym =
      isValidEan13(code) || resolveSymbology(code) === "EAN13"
        ? "EAN13"
        : "CODE128";

    result.set(p.id, {
      productId: p.id,
      name: p.name,
      mrpPaise: p.mrp,
      pricePaise: p.price,
      barcode: code,
      symbology: sym,
      unit: p.unit,
    });
  }

  return result;
}
