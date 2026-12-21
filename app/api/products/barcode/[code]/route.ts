import { sellableStock, withLegacyStock, withLegacyStockThreshold } from "@/lib/inventory/quantity";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { rateLimit } from "@/lib/rateLimit";
import { verifyMobileToken } from "@/lib/auth/mobileToken";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  try {
    const session = await auth();
    const mobileAuth = verifyMobileToken(request.headers.get("authorization"));
    const allowTestHeaders = process.env.NODE_ENV === "test";

    const userId =
      (session?.user as any)?.id ||
      mobileAuth?.sub ||
      (allowTestHeaders ? request.headers.get("x-user-id") : null);
    const role =
      (session?.user as any)?.role ||
      mobileAuth?.role ||
      (allowTestHeaders ? request.headers.get("x-user-role") : null);
    const isAuth = Boolean(session?.user || mobileAuth || userId || role);

    if (!isAuth) {
      return NextResponse.json({ error: "Unauthorized: Authentication required" }, { status: 401 });
    }

    // Rate limiting: 60 requests per minute per user/client to protect catalog and prevent abuse
    const rateKey = `barcode-lookup:${userId || (session?.user as any)?.email || "auth_user"}`;
    if (!rateLimit(rateKey, 60, 60 * 1000)) {
      return NextResponse.json(
        { error: "Too many requests. Please try again later." },
        { status: 429 }
      );
    }

    const { code } = await params;
    if (!code || typeof code !== "string") {
      return NextResponse.json({ error: "Barcode or item code required" }, { status: 400 });
    }

    const decoded = decodeURIComponent(code).trim();
    if (!decoded) {
      return NextResponse.json({ error: "Barcode or item code cannot be empty" }, { status: 400 });
    }

    const visibility = role === "ADMIN" ? {} : { isActive: true };
    const product = await db.product.findFirst({
      where: { ...visibility, barcodes: { some: { code: decoded } } },
      include: { category: true },
    }) ?? await db.product.findFirst({
      where: { ...visibility, OR: [{ itemCode: decoded }, { slug: decoded.toLowerCase() }] },
      include: { category: true },
    });

    if (!product) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 });
    }

    // Hide inactive catalog products from non-admin storefront customers
    if (role !== "ADMIN" && !product.isActive) {
      return NextResponse.json({ error: "Product not found" }, { status: 404 });
    }

    // Admins receive the rich internal view (category, stockQty, itemCode, barcode, timestamps)
    if (role === "ADMIN") {
      return NextResponse.json({ product: withLegacyStockThreshold(product) });
    }

    // Keep the storefront stock quantities and unit metadata available to installed apps.
    const isAvailable = Boolean(product.isActive && sellableStock(product));
    const safeProduct = withLegacyStock({
      id: product.id,
      name: product.name,
      slug: product.slug,
      price: product.price,
      mrp: product.mrp,
      image: product.imageUrl || null,
      imageUrl: product.imageUrl || null,
      emoji: product.emoji || "📦",
      unit: product.unit,
      stockMilli: product.stockMilli,
      qtyStepMilli: product.qtyStepMilli,
      isLoose: product.isLoose,
      uom: product.uom,
      availability: isAvailable ? "IN_STOCK" : "OUT_OF_STOCK",
      isAvailable,
    });

    return NextResponse.json({ product: safeProduct });
  } catch (error: any) {
    console.error("GET /api/products/barcode/[code] error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to lookup product by barcode" },
      { status: 500 }
    );
  }
}
