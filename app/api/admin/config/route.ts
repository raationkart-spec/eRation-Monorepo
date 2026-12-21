import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { revalidateCatalog } from "@/lib/catalogCache";

export async function PUT(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN"]);
    if (!authCheck.authorized) return authCheck.response!;

    const body = await request.json();
    const {
      deliveryFee,
      freeDeliveryThreshold,
      minOrderValue,
      storeName,
      isStoreOpen,
      posLoyaltyEnabled,
      pincodesToAdd,
      pincodeToRemove,
    } = body;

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
