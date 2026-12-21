import { MILLI_PER_UNIT } from "@/lib/inventory/quantity";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { randomUUID } from "node:crypto";
import type { ImportRollbackRow, NormalizedPOSRow } from "@/lib/inventory/types";
import { applyProductStockChange, recordStockMovements, type StockMovementEntry } from "@/lib/inventory/ledger";
import { IMPORT_BATCH_SIZE } from "@/lib/inventory/importRollback";
import { generatePreviewToken } from "@/lib/inventory/parser";

export const maxDuration = 300;

class ImportConflict extends Error {}

/** Optional v2 columns (cost, uom, loose, reorder, rack) as Prisma product fields. */
function extraProductData(row: NormalizedPOSRow) {
  return {
    ...(row.costPaise !== undefined && { costPrice: row.costPaise }),
    ...(row.uom && { uom: row.uom as never }),
    ...(row.isLoose !== undefined && { isLoose: row.isLoose }),
    ...(row.reorderLevelMilli !== undefined && { reorderLevelMilli: row.reorderLevelMilli }),
    ...(row.rack && { rackLocation: row.rack }),
  };
}

async function addBarcodes(tx: Parameters<Parameters<typeof db.$transaction>[0]>[0], productId: string, row: NormalizedPOSRow) {
  const codes = (row.barcodes ?? []).filter((c) => c && c !== row.itemCode);
  if (!codes.length) return;
  // Codes owned by another product are skipped, not stolen.
  await tx.productBarcode.createMany({ data: codes.map((code) => ({ productId, code })), skipDuplicates: true });
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    const allowTestHeaders = process.env.NODE_ENV === "test";
    const role =
      session?.user?.role ||
      (allowTestHeaders ? request.headers.get("x-user-role") : null);
    const isAuth = Boolean(
      session?.user ||
        (allowTestHeaders && (request.headers.get("x-user-id") || request.headers.get("x-user-role")))
    );

    if (!isAuth) {
      return NextResponse.json({ error: "Unauthorized: Authentication required" }, { status: 401 });
    }

    if (role !== "ADMIN" && role !== "MANAGER") {
      return NextResponse.json({ error: "Forbidden: Admin access required" }, { status: 403 });
    }

    const adminEmail =
      session?.user?.email ||
      (allowTestHeaders ? request.headers.get("x-user-email") : null) ||
      "admin@semart.in";

    const body = await request.json();
    const {
      fileHash,
      previewToken,
      forceRecommit = false,
      fileName = "inventory.xlsx",
      sheetName = "Export Items",
      rows,
      autoHideIncomplete = true,
      defaultCategorySlug = "general",
      skipErrors = true,
      fileSize = 0,
    } = body;

    if (!fileHash || typeof fileHash !== "string") {
      return NextResponse.json({ error: "fileHash is required for idempotent import" }, { status: 400 });
    }

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ error: "No inventory rows provided for import" }, { status: 400 });
    }

    // Validate preview token if supplied
    if (previewToken) {
      const expectedToken = generatePreviewToken(fileHash, rows.length);
      if (previewToken !== expectedToken) {
        return NextResponse.json(
          { error: "Invalid preview token. Please preview the file again." },
          { status: 400 }
        );
      }
    }

    // Check for duplicate commit (Binding Addition 6: Replay and concurrency safety)
    const existingImport = await db.inventoryImport.findFirst({
      where: {
        fileHash,
        status: "COMMITTED",
      },
      orderBy: { createdAt: "desc" },
    });

    if (existingImport && !forceRecommit) {
      return NextResponse.json(
        {
          error: `Conflict: This workbook has already been committed on ${existingImport.createdAt.toISOString()}`,
          isAlreadyImported: true,
          importId: existingImport.id,
        },
        { status: 409 }
      );
    }

    // Resolve or create fallback category
    let targetCategory = await db.category.findUnique({
      where: { slug: defaultCategorySlug },
    });

    if (!targetCategory) {
      const firstCategory = await db.category.findFirst({
        orderBy: { sortOrder: "asc" },
      });
      if (firstCategory) {
        targetCategory = firstCategory;
      } else {
        targetCategory = await db.category.upsert({
          where: { slug: "general" },
          update: {},
          create: {
            id: "cat_general",
            name: "General Grocery",
            slug: "general",
            emoji: "🛒",
            isActive: true,
          },
        });
      }
    }

    const categorySlug = targetCategory.slug;
    const categories = await db.category.findMany({ select: { slug: true, name: true } });
    const categoryFor = (row: NormalizedPOSRow) => {
      const wanted = row.categoryName?.trim().toLowerCase();
      if (!wanted) return categorySlug;
      return categories.find((c) => c.slug === wanted || c.name.toLowerCase() === wanted)?.slug ?? categorySlug;
    };

    const orderedRows = (rows as NormalizedPOSRow[]).slice().sort((a, b) =>
      (a.existingProductId ?? "").localeCompare(b.existingProductId ?? "")
    );

    // Commit the catalog, movements and audit together.
    const commitResult = await db.$transaction(
      async (tx) => {
        // Serialize same-workbook commits, including when no audit row exists yet.
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${fileHash}, 0))`;
        const recheck = await tx.inventoryImport.findFirst({
          where: { fileHash, status: "COMMITTED" },
        });
        if (recheck && !forceRecommit) {
          throw new ImportConflict("Workbook already committed by concurrent request");
        }

        let created = 0;
        let updated = 0;
        let skipped = 0;
        let errors = 0;
        let shortages = 0;
        let missingCodes = 0;

        const importId = randomUUID();
        const rollbackRows: ImportRollbackRow[] = [];
        const movements: StockMovementEntry[] = [];
        const actorId = session?.user?.id;

        for (const row of orderedRows) {
          if (row.action === "ERROR" || row.action === "CONFLICT") {
            errors++;
            if (!skipErrors) {
              throw new Error(`Import stopped on row ${row.rowNumber}: ${row.errors.join(", ")}`);
            }
            continue;
          }

          if (row.stockQty < 0) {
            shortages++;
          }
          if (!row.itemCode) {
            missingCodes++;
          }

          if (row.action === "SKIP") {
            skipped++;
            continue;
          }

          if (row.action === "UPDATE" && row.existingProductId) {
            const existing = await tx.product.findUnique({
              where: { id: row.existingProductId },
            });

            if (existing) {
              await tx.product.update({
                where: { id: existing.id },
                data: {
                  name: row.name,
                  mrp: row.mrpPaise,
                  price: row.pricePaise,
                  unit: existing.unit || row.unit || "1 unit",
                  ...extraProductData(row),
                  ...(row.itemCode && {
                    itemCode: row.itemCode,
                    barcode: row.itemCode,
                    barcodeSymbology: row.barcodeSymbology || "CODE128",
                  }),
                },
              });
              await addBarcodes(tx, existing.id, row);
              await applyProductStockChange(tx, existing.id, {
                target: row.stockMilli ?? row.stockQty * MILLI_PER_UNIT,
                type: "EXCEL_IMPORT",
                referenceId: importId,
                reason: "Inventory workbook imported",
                actorId,
              }, movements);
              rollbackRows.push({
                productId: existing.id,
                deltaMilli: movements[movements.length - 1].deltaMilli,
                previous: {
                  name: existing.name,
                  mrp: existing.mrp,
                  price: existing.price,
                  unit: existing.unit,
                  itemCode: existing.itemCode,
                  barcode: existing.barcode,
                  barcodeSymbology: existing.barcodeSymbology,
                  isActive: existing.isActive,
                },
              });
              updated++;
            } else {
              skipped++;
            }
          } else if (row.action === "CREATE") {
            const baseSlug =
              row.slug ||
              row.name
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/(^-|-$)+/g, "");

            // Verify slug uniqueness
            const slugCollision = await tx.product.findUnique({
              where: { slug: baseSlug },
            });
            const finalSlug = slugCollision ? `${baseSlug}-${Date.now()}` : baseSlug;

            const finalActive = autoHideIncomplete ? false : true;

            const createdProduct = await tx.product.create({
              data: {
                name: row.name,
                slug: finalSlug,
                categorySlug: categoryFor(row),
                unit: row.unit || "1 unit",
                ...extraProductData(row),
                ...(row.costPaise !== undefined && { avgCost: row.costPaise }),
                mrp: row.mrpPaise,
                price: row.pricePaise,
                lowStockMilli: 5000,
                emoji: "📦",
                itemCode: row.itemCode || null,
                barcode: row.itemCode || null,
                barcodeSymbology: row.barcodeSymbology || null,
                tags: [],
                isActive: finalActive,
                isFeatured: false,
                sortOrder: 0,
              },
            });

            await addBarcodes(tx, createdProduct.id, row);
            await applyProductStockChange(tx, createdProduct.id, {
              target: row.stockMilli ?? row.stockQty * MILLI_PER_UNIT,
              type: "EXCEL_IMPORT",
              referenceId: importId,
              reason: "Inventory workbook imported",
              actorId,
            }, movements);
            rollbackRows.push({
              productId: createdProduct.id,
              deltaMilli: movements[movements.length - 1].deltaMilli,
              previous: null,
            });

            created++;
          } else {
            skipped++;
          }
          if (movements.length >= IMPORT_BATCH_SIZE) {
            await recordStockMovements(tx, movements);
            movements.length = 0;
          }
        }
        await recordStockMovements(tx, movements);

        const auditLog = await tx.inventoryImport.create({
          data: {
            id: importId,
            fileHash,
            fileName,
            fileSize: Number(fileSize) || 0,
            sheetName,
            importedBy: adminEmail,
            totalRows: rows.length,
            createdCount: created,
            updatedCount: updated,
            skippedCount: skipped,
            errorCount: errors,
            shortageCount: shortages,
            missingCodeCount: missingCodes,
            status: "COMMITTED",
            rollbackRows,
            summary: {
              autoHideIncomplete,
              defaultCategorySlug,
              timestamp: new Date().toISOString(),
            },
          },
        });

        return {
          importId: auditLog.id,
          createdCount: created,
          updatedCount: updated,
          skippedCount: skipped,
          errorCount: errors,
          shortageCount: shortages,
          auditLogId: auditLog.id,
        };
      },
      { timeout: 270_000, maxWait: 5_000 }
    );

    return NextResponse.json({ success: true, ...commitResult }, { status: 201 });
  } catch (error) {
    console.error("POST /api/admin/inventory/import/commit error:", error);
    if (error instanceof ImportConflict) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    return NextResponse.json(
      { error: "Failed to commit inventory import" },
      { status: 500 }
    );
  }
}
