import { toStockMilli, withLegacyStockThreshold } from "@/lib/inventory/quantity";
import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { applyProductStockChange } from "@/lib/inventory/ledger";
import { resolveSymbology } from "@/lib/inventory/barcode";
import { revalidateCatalog } from "@/lib/catalogCache";

function isSafeImageUrl(url: string): boolean {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("vbscript:")) return false;
  return lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("/");
}

function sanitizeMedia(
  imageUrlsInput: any,
  singleImageUrlInput: any
): { imageUrls: string[]; imageUrl: string | null } {
  let urls: string[] = [];

  if (Array.isArray(imageUrlsInput)) {
    for (const item of imageUrlsInput) {
      if (typeof item === "string") {
        const trimmed = item.trim();
        if (trimmed) {
          if (!isSafeImageUrl(trimmed)) {
            throw new Error("Invalid or unsafe image URL detected");
          }
          if (!urls.includes(trimmed)) {
            urls.push(trimmed);
          }
        }
      }
    }
  }

  if (
    urls.length === 0 &&
    typeof singleImageUrlInput === "string" &&
    singleImageUrlInput.trim()
  ) {
    const trimmed = singleImageUrlInput.trim();
    if (!isSafeImageUrl(trimmed)) {
      throw new Error("Invalid or unsafe image URL detected");
    }
    urls.push(trimmed);
  }

  if (urls.length > 10) {
    urls = urls.slice(0, 10);
  }

  return {
    imageUrls: urls,
    imageUrl: urls.length > 0 ? urls[0] : null,
  };
}

function normalizeItemCode(val: any): {
  itemCode: string | null;
  barcode: string | null;
  barcodeSymbology: string | null;
} {
  if (val === undefined || val === null) {
    return { itemCode: null, barcode: null, barcodeSymbology: null };
  }
  const trimmed = String(val).trim();
  if (trimmed.length === 0) {
    return { itemCode: null, barcode: null, barcodeSymbology: null };
  }
  if (trimmed.length > 80) {
    throw new Error("Item code must be 80 characters or fewer");
  }
  if (!/^[\x20-\x7E]+$/.test(trimmed)) {
    throw new Error("Item code contains invalid characters (must be printable ASCII)");
  }
  const symbology = resolveSymbology(trimmed) || "CODE128";
  return {
    itemCode: trimmed,
    barcode: trimmed,
    barcodeSymbology: symbology,
  };
}

const MASTER_INT_FIELDS = [
  "costPrice", "wholesalePrice", "wholesaleMinQtyMilli", "reorderLevelMilli", "reorderQtyMilli", "qtyStepMilli",
] as const;
const UOMS = ["PCS", "KG", "G", "L", "ML", "PACK", "BOX", "DOZEN"];

/** Validates the P3-5 item-master fields. Throws RangeError on bad input. Undefined = leave unchanged. */
function pickMasterFields(body: Record<string, any>) {
  const out: Record<string, any> = {};
  for (const f of MASTER_INT_FIELDS) {
    if (body[f] === undefined) continue;
    if (body[f] === null || body[f] === "") {
      if (f === "qtyStepMilli") throw new RangeError("qtyStepMilli is required");
      out[f] = null;
      continue;
    }
    const n = Number(body[f]);
    if (!Number.isInteger(n) || n < 0 || n > 2_147_483_647 || (f === "qtyStepMilli" && n < 1)) {
      throw new RangeError(`${f} must be a non-negative integer`);
    }
    out[f] = n;
  }
  if (body.uom !== undefined) {
    if (!UOMS.includes(body.uom)) throw new RangeError("Invalid unit of measure");
    out.uom = body.uom;
  }
  for (const f of ["isLoose", "trackBatch"] as const) {
    if (body[f] !== undefined) out[f] = Boolean(body[f]);
  }
  if (body.rackLocation !== undefined) out.rackLocation = body.rackLocation ? String(body.rackLocation).trim().slice(0, 60) : null;
  if (body.preferredSupplierId !== undefined) out.preferredSupplierId = body.preferredSupplierId || null;
  if (body.alternateUnits !== undefined) {
    if (body.alternateUnits !== null && !Array.isArray(body.alternateUnits)) throw new RangeError("alternateUnits must be a list");
    out.alternateUnits = body.alternateUnits ?? Prisma.DbNull;
  }
  return out;
}

export async function GET(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;

    // Optional server-side filtering/paging (load test P6-1: the unfiltered list is ~9 MB at 10k SKUs).
    // With no params the legacy full list is returned so existing admin screens keep working.
    const sp = request.nextUrl.searchParams;
    const q = sp.get("q")?.trim().slice(0, 80);
    const limitParam = Number(sp.get("limit"));
    const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 500) : null;
    const cursor = sp.get("cursor");
    const where: Prisma.ProductWhereInput = q
      ? { OR: [
          { name: { contains: q, mode: "insensitive" } },
          { itemCode: { contains: q, mode: "insensitive" } },
          { barcode: { contains: q } },
        ] }
      : {};

    const rows = await db.product.findMany({
      where,
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      include: { barcodes: { select: { code: true } } },
      ...(limit && { take: limit + 1, ...(cursor && { cursor: { id: cursor }, skip: 1 }) }),
    });
    const hasMore = limit !== null && rows.length > limit;
    const products = hasMore ? rows.slice(0, limit!) : rows;

    return NextResponse.json({
      products: products.map(withLegacyStockThreshold),
      ...(limit !== null && { nextCursor: hasMore ? products[products.length - 1].id : null }),
    });
  } catch (error) {
    console.error("GET /api/admin/products error:", error);
    return NextResponse.json(
      { error: "Failed to fetch products" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;

    const body = await request.json();
    const {
      name,
      slug,
      description,
      categorySlug,
      brand,
      unit,
      mrp,
      price,
      stockQty,
      stockMilli,
      lowStockMilli,
      lowStockThreshold = 5,
      emoji = "📦",
      imageUrl,
      imageUrls,
      itemCode,
      tags = [],
      isActive = true,
      isFeatured = false,
      sortOrder = 0,
    } = body;
    const master = pickMasterFields(body);

    if (!name || !categorySlug || !unit || mrp === undefined || price === undefined) {
      return NextResponse.json(
        { error: "Missing required product fields" },
        { status: 400 }
      );
    }

    // Process & validate item code & barcode
    let codeData;
    try {
      codeData = normalizeItemCode(itemCode);
    } catch (err: any) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }

    if (codeData.itemCode) {
      const existing = await db.product.findUnique({
        where: { itemCode: codeData.itemCode },
      });
      if (existing) {
        return NextResponse.json(
          {
            error: `Item code "${codeData.itemCode}" is already assigned to another product (${existing.name})`,
          },
          { status: 409 }
        );
      }
    }

    // Process & validate media
    let mediaData;
    try {
      mediaData = sanitizeMedia(imageUrls, imageUrl);
    } catch (err: any) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }

    const generatedSlug =
      slug ||
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)+/g, "");

    const product = await db.$transaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          name,
          slug: generatedSlug,
          description: description || null,
          categorySlug,
          brand: brand || null,
          unit,
          mrp: Number(mrp),
          price: Number(price),
          lowStockMilli: toStockMilli(lowStockMilli, lowStockThreshold),
          emoji,
          imageUrl: mediaData.imageUrl,
          imageUrls: mediaData.imageUrls,
          itemCode: codeData.itemCode,
          barcode: codeData.barcode,
          barcodeSymbology: codeData.barcodeSymbology,
          tags: Array.isArray(tags) ? tags : [],
          isActive: Boolean(isActive),
          isFeatured: Boolean(isFeatured),
          sortOrder: Number(sortOrder),
          ...master,
        },
      });
      const quantity = await applyProductStockChange(tx, created.id, {
        target: toStockMilli(stockMilli, stockQty ?? 0),
        type: "MANUAL_ADJUSTMENT",
        reason: "Initial product stock",
        actorId: authCheck.user?.id,
      });
      return { ...created, stockMilli: quantity };
    });

    revalidateCatalog();
    return NextResponse.json({ product: withLegacyStockThreshold(product) }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/admin/products error:", error);
    if (error instanceof RangeError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error.code === "P2002") {
      const target = [error.meta?.target ?? ""].flat().map(String);
      if (target.includes("itemCode") || String(error.message).includes("itemCode")) {
        return NextResponse.json(
          { error: "Item code is already assigned to another product" },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: "Unique constraint failed on product " + target.join(", ") },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "Failed to create product" },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;

    const body = await request.json();
    const { id, stockQty, stockMilli, lowStockThreshold, lowStockMilli, ...data } = body;

    if (!id) {
      return NextResponse.json(
        { error: "Product ID is required" },
        { status: 400 }
      );
    }

    const editableFields = [
      "name", "slug", "description", "categorySlug", "brand", "unit", "mrp", "price",
      "emoji", "tags", "isActive", "isFeatured", "sortOrder", "itemCode", "barcode",
      "barcodeSymbology", "uom", "isLoose", "qtyStepMilli", "reorderLevelMilli",
      "reorderQtyMilli", "trackBatch", "wholesalePrice", "wholesaleMinQtyMilli", "alternateUnits",
      "costPrice", "rackLocation", "preferredSupplierId",
    ];
    const updateData = Object.fromEntries(
      editableFields.filter((field) => Object.hasOwn(data, field)).map((field) => [field, data[field]])
    );

    Object.assign(updateData, pickMasterFields(data));

    // Numerical and type conversions
    if (data.mrp !== undefined) updateData.mrp = Number(data.mrp);
    if (data.price !== undefined) updateData.price = Number(data.price);
    if (lowStockThreshold !== undefined || lowStockMilli !== undefined) {
      updateData.lowStockMilli = toStockMilli(lowStockMilli, lowStockThreshold);
    }
    if (data.sortOrder !== undefined) updateData.sortOrder = Number(data.sortOrder);
    if (data.isActive !== undefined) updateData.isActive = Boolean(data.isActive);
    if (data.isFeatured !== undefined)
      updateData.isFeatured = Boolean(data.isFeatured);

    // Explicit item code & barcode handling
    if ("itemCode" in data) {
      let codeData;
      try {
        codeData = normalizeItemCode(data.itemCode);
      } catch (err: any) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }

      if (codeData.itemCode) {
        const conflict = await db.product.findFirst({
          where: {
            itemCode: codeData.itemCode,
            id: { not: id },
          },
        });
        if (conflict) {
          return NextResponse.json(
            {
              error: `Item code "${codeData.itemCode}" is already assigned to another product (${conflict.name})`,
            },
            { status: 409 }
          );
        }
      }

      updateData.itemCode = codeData.itemCode;
      updateData.barcode = codeData.barcode;
      updateData.barcodeSymbology = codeData.barcodeSymbology;
    }

    // Explicit media handling
    if ("imageUrls" in data || "imageUrl" in data) {
      let mediaData;
      try {
        mediaData = sanitizeMedia(data.imageUrls, data.imageUrl);
      } catch (err: any) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      updateData.imageUrls = mediaData.imageUrls;
      updateData.imageUrl = mediaData.imageUrl;
    }

    const product = await db.$transaction(async (tx) => {
      const updated = await tx.product.update({ where: { id }, data: updateData });
      if (stockMilli === undefined && stockQty === undefined) return updated;

      const quantity = await applyProductStockChange(tx, id, {
        target: toStockMilli(stockMilli, stockQty),
        type: "MANUAL_ADJUSTMENT",
        reason: "Product edited",
        actorId: authCheck.user?.id,
      });
      return { ...updated, stockMilli: quantity };
    });

    revalidateCatalog();
    return NextResponse.json({ product: withLegacyStockThreshold(product) });
  } catch (error: any) {
    console.error("PUT /api/admin/products error:", error);
    if (error instanceof RangeError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error.code === "P2002") {
      const target = [error.meta?.target ?? ""].flat().map(String);
      if (target.includes("itemCode") || String(error.message).includes("itemCode")) {
        return NextResponse.json(
          { error: "Item code is already assigned to another product" },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: "Unique constraint failed on product " + target.join(", ") },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "Failed to update product" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json(
        { error: "Product ID is required" },
        { status: 400 }
      );
    }

    // Soft delete: set isActive to false
    const product = await db.product.update({
      where: { id },
      data: { isActive: false },
    });

    revalidateCatalog();
    return NextResponse.json({ product: withLegacyStockThreshold(product) });
  } catch (error: any) {
    console.error("DELETE /api/admin/products error:", error);
    return NextResponse.json(
      { error: "Failed to delete product" },
      { status: 500 }
    );
  }
}
