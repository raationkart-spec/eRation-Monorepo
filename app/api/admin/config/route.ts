import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { revalidateCatalog } from "@/lib/catalogCache";
import { z } from "zod";

const paise = z.coerce.number().int().min(0).max(100_000_000);
const configBody = z.object({
  deliveryFee: paise.optional(),
  freeDeliveryThreshold: paise.optional(),
  minOrderValue: paise.optional(),
  storeName: z.string().trim().min(1).max(100).optional(),
  isStoreOpen: z.boolean().optional(),
  posLoyaltyEnabled: z.boolean().optional(),
  pincodesToAdd: z.array(z.string().trim().regex(/^\d{6}$/, "Pincodes must be 6 digits")).max(200).optional(),
  pincodeToRemove: z.string().trim().regex(/^\d{6}$/).optional(),
});

/** Full store configuration for the admin settings screen (not the public subset). */
export async function GET() {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;
    const config = await db.storeConfig.findUnique({ where: { id: "default" } });
    return NextResponse.json({ config });
  } catch (error) {
    console.error("GET /api/admin/config error:", error);
    return NextResponse.json({ error: "Failed to load configuration" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN"]);
    if (!authCheck.authorized) return authCheck.response!;

    const parsed = configBody.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid configuration" }, { status: 400 });
    }
    const {
      deliveryFee,
      freeDeliveryThreshold,
      minOrderValue,
      storeName,
      isStoreOpen,
      posLoyaltyEnabled,
      pincodesToAdd,
      pincodeToRemove,
    } = parsed.data;

    const config = await db.storeConfig.upsert({
      where: { id: "default" },
      update: {
        ...(deliveryFee !== undefined && { deliveryFee: Number(deliveryFee) }),
        ...(freeDeliveryThreshold !== undefined && { freeDeliveryThreshold: Number(freeDeliveryThreshold) }),
        ...(minOrderValue !== undefined && { minOrderValue: Number(minOrderValue) }),
        ...(storeName && { storeName }),
        ...(isStoreOpen !== undefined && { isStoreOpen: Boolean(isStoreOpen) }),
        ...(posLoyaltyEnabled !== undefined && { posLoyaltyEnabled: Boolean(posLoyaltyEnabled) }),
      },
      create: {
        id: "default",
        deliveryFee: Number(deliveryFee || 3900),
        freeDeliveryThreshold: Number(freeDeliveryThreshold || 39900),
        minOrderValue: Number(minOrderValue || 9900),
        storeName: storeName || "Semart",
        isStoreOpen: isStoreOpen !== undefined ? Boolean(isStoreOpen) : true,
        posLoyaltyEnabled: posLoyaltyEnabled !== undefined ? Boolean(posLoyaltyEnabled) : false,
      },
    });

    if (pincodesToAdd && Array.isArray(pincodesToAdd)) {
      for (const p of pincodesToAdd) {
        await db.serviceablePincode.upsert({
          where: { pincode: String(p) },
          update: {},
          create: { pincode: String(p) },
        });
      }
    }

    if (pincodeToRemove) {
      await db.serviceablePincode.deleteMany({
        where: { pincode: String(pincodeToRemove) },
      });
    }

    const allPincodes = await db.serviceablePincode.findMany();

    revalidateCatalog();
    return NextResponse.json({
      config,
      pincodes: allPincodes.map((p) => p.pincode),
    });
  } catch (error) {
    console.error("PUT /api/admin/config error:", error);
    return NextResponse.json(
      { error: "Failed to update store configuration" },
      { status: 500 }
    );
  }
}
