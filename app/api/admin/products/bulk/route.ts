import { toStockMilli, withLegacyStockThreshold } from "@/lib/inventory/quantity";
import { randomUUID } from "node:crypto";
import { applyProductStockChange, recordStockMovements, type StockMovementEntry } from "@/lib/inventory/ledger";
import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { revalidateCatalog } from "@/lib/catalogCache";

export const maxDuration = 30;

export async function POST(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;

    const { products } = await request.json();
    if (!Array.isArray(products) || products.length === 0) {
      return NextResponse.json(
        { error: "No products provided for import" },
        { status: 400 }
      );
    }

    // Process all products inside a database transaction
    const results = await db.$transaction(async (tx) => {
      const upserted = [];
      const importId = randomUUID();
      const movements: StockMovementEntry[] = [];
      for (const p of products) {
        const slug =
          p.slug ||
          p.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/(^-|-$)+/g, "");

        const itemCode = p.itemCode ? String(p.itemCode).trim() : null;
        const barcode = p.barcode || itemCode || null;
        const barcodeSymbology = p.barcodeSymbology || (itemCode ? "CODE128" : null);

        // Check if matching by itemCode or slug
        let existing = null;
        if (itemCode) {
          existing = await tx.product.findUnique({ where: { itemCode } });
        }
        if (!existing) {
          existing = await tx.product.findUnique({ where: { slug } });
        }

        let imageUrls: string[] = [];
        if (Array.isArray(p.imageUrls)) {
          imageUrls = p.imageUrls.map((u: any) => String(u).trim()).filter(Boolean);
        } else if (typeof p.imageUrls === "string") {
          imageUrls = p.imageUrls.split(/[,|]+/).map((u: string) => u.trim()).filter(Boolean);
        }
        if (imageUrls.length === 0 && p.imageUrl) {
          imageUrls = [String(p.imageUrl).trim()];
        }
        const imageUrl = imageUrls.length > 0 ? imageUrls[0] : (p.imageUrl || null);

        const dataPayload = {
          name: p.name,
          categorySlug: p.categorySlug,
          brand: p.brand || null,
          unit: p.unit || "1 unit",
          mrp: Number(p.mrp),
          price: Number(p.price),
          lowStockMilli: toStockMilli(p.lowStockMilli, p.lowStockThreshold ?? 5),
          emoji: p.emoji || "📦",
          imageUrl,
          imageUrls,
          description: p.description || null,
          tags: Array.isArray(p.tags) ? p.tags : [],
          isActive: Boolean(p.isActive),
          isFeatured: Boolean(p.isFeatured ?? false),
          sortOrder: Number(p.sortOrder ?? 0),
          ...(itemCode && { itemCode }),
          ...((itemCode || p.barcode) && { barcode, barcodeSymbology }),
        };

        const product = existing
          ? await tx.product.update({ where: { id: existing.id }, data: dataPayload })
          : await tx.product.create({ data: { ...dataPayload, slug } });
        const stockMilli = await applyProductStockChange(tx, product.id, {
          target: toStockMilli(p.stockMilli, p.stockQty ?? 0),
          type: "EXCEL_IMPORT",
          referenceId: importId,
          reason: "Bulk product upload",
          actorId: authCheck.user?.id,
        }, movements);
        upserted.push(withLegacyStockThreshold({ ...product, stockMilli }));
      }

      await recordStockMovements(tx, movements);

      // Record audit log entry
      await tx.inventoryImport.create({
        data: {
          id: importId,
          fileHash: `bulk_api_${Date.now()}`,
          fileName: "bulk_api_upsert.json",
          fileSize: 0,
          sheetName: "API_BULK",
          importedBy: authCheck.user?.email || "admin@semart.in",
          totalRows: products.length,
          createdCount: upserted.length,
          updatedCount: 0,
          skippedCount: 0,
          errorCount: 0,
          shortageCount: upserted.filter((p) => p.stockMilli < 0).length,
          missingCodeCount: upserted.filter((p) => !p.itemCode).length,
          status: "COMMITTED",
          summary: {
            upsertedCount: upserted.length,
            timestamp: new Date().toISOString(),
          },
        },
      });

      return upserted;
    });

    revalidateCatalog();
    return NextResponse.json(
      { imported: results.length, products: results },
      { status: 201 }
    );
  } catch (error: any) {
    console.error("POST /api/admin/products/bulk error:", error);
    return NextResponse.json(
      { error: "Bulk import failed: " + (error.message || "Unknown error") },
      { status: 500 }
    );
  }
}
