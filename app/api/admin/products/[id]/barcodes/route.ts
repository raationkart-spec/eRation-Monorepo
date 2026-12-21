import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { revalidateCatalog } from "@/lib/catalogCache";

type Ctx = { params: Promise<{ id: string }> };

const body = z.object({
  code: z.string().trim().min(1).max(80).regex(/^[\x20-\x7E]+$/, "Barcode must be printable ASCII"),
  unitMultiplierMilli: z.number().int().min(1).max(1_000_000_000).optional(),
  priceOverride: z.number().int().min(0).max(2_147_483_647).nullish(),
});

export async function GET(_req: NextRequest, { params }: Ctx) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  const { id } = await params;
  return NextResponse.json({ barcodes: await db.productBarcode.findMany({ where: { productId: id }, orderBy: { code: "asc" } }) });
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const data = body.parse(await request.json());
    if (!(await db.product.findUnique({ where: { id }, select: { id: true } }))) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 });
    }
    const owner = await db.productBarcode.findUnique({ where: { code: data.code }, include: { product: { select: { name: true } } } });
    if (owner) {
      return NextResponse.json({ error: `Barcode already used by "${owner.product.name}"` }, { status: 409 });
    }
    const barcode = await db.productBarcode.create({ data: { productId: id, ...data } });
    revalidateCatalog();
    return NextResponse.json({ barcode }, { status: 201 });
  } catch (error) {
    if (error instanceof z.ZodError) return NextResponse.json({ error: error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    if ((error as { code?: string }).code === "P2002") return NextResponse.json({ error: "Barcode already in use" }, { status: 409 });
    console.error("barcode create error:", error);
    return NextResponse.json({ error: "Failed to add barcode" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, { params }: Ctx) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const { code, ...data } = body.parse(await request.json());
    const result = await db.productBarcode.updateMany({ where: { productId: id, code }, data });
    if (!result.count) return NextResponse.json({ error: "Barcode not found" }, { status: 404 });
    revalidateCatalog();
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof z.ZodError) return NextResponse.json({ error: error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    return NextResponse.json({ error: "Failed to update barcode" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  const { id } = await params;
  const code = request.nextUrl.searchParams.get("code");
  if (!code) return NextResponse.json({ error: "code is required" }, { status: 400 });
  const result = await db.productBarcode.deleteMany({ where: { productId: id, code } });
  revalidateCatalog();
  return NextResponse.json({ deleted: result.count });
}
