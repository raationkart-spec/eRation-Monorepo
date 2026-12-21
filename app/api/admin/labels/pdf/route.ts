import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { ensureProductBarcodes } from "@/lib/labels/service";
import { generateLabelsPdf } from "@/lib/labels/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  template: z.enum(["38x25", "50x25", "a4_65up"]).default("38x25"),
  packDate: z.string().trim().max(32).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        qty: z.number().int().min(1).max(500),
      })
    )
    .min(1)
    .max(200),
});

export async function POST(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;

  try {
    const body = await request.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid label print request", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { template, packDate, items } = parsed.data;
    const barcodeMap = await ensureProductBarcodes(
      db,
      items.map((i) => i.productId)
    );

    const pdfItems = items
      .map((reqItem) => {
        const info = barcodeMap.get(reqItem.productId);
        if (!info) return null;
        return {
          name: info.name,
          mrpPaise: info.mrpPaise,
          pricePaise: info.pricePaise,
          barcode: info.barcode,
          qty: reqItem.qty,
          packDate: packDate || undefined,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (pdfItems.length === 0) {
      return NextResponse.json(
        { error: "No valid products found for labels" },
        { status: 404 }
      );
    }

    const pdfBuffer = await generateLabelsPdf(pdfItems, template);

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="semart-labels-${template}.pdf"`,
      },
    });
  } catch (error) {
    console.error("POST /api/admin/labels/pdf error:", error);
    return NextResponse.json(
      { error: "Failed to generate label PDF" },
      { status: 500 }
    );
  }
}
