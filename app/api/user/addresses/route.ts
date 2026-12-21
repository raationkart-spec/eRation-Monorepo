import { NextRequest, NextResponse } from "next/server";
import { resolveRequester } from "@/lib/orders/access";
import { db } from "@/lib/db";
import { z } from "zod";

const MAX_ADDRESSES = 20;
const short = (max: number) => z.string().trim().min(1).max(max);
const optional = (max: number) => z.string().trim().max(max).nullish();
const addressBody = z.object({
  label: optional(40), name: short(100), phone: short(20), line1: short(200), line2: optional(200),
  landmark: optional(200), city: short(80), state: short(80), pincode: z.string().trim().regex(/^\d{6}$/, "Pincode must be 6 digits"),
  isDefault: z.boolean().optional(),
});

export async function GET(request: NextRequest) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const addresses = await db.address.findMany({
      where: { userId: requester.id },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({ addresses });
  } catch (error) {
    console.error("GET /api/user/addresses error:", error);
    return NextResponse.json(
      { error: "Failed to fetch addresses" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const parsed = addressBody.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Missing or invalid address fields" }, { status: 400 });
    }
    const { label, name, phone, line1, line2, landmark, city, state, pincode, isDefault } = parsed.data;
    if ((await db.address.count({ where: { userId: requester.id } })) >= MAX_ADDRESSES) {
      return NextResponse.json({ error: `You can save up to ${MAX_ADDRESSES} addresses` }, { status: 400 });
    }

    // If setting as default, clear existing default address
    if (isDefault) {
      await db.address.updateMany({
        where: { userId: requester.id, isDefault: true },
        data: { isDefault: false },
      });
    }

    const address = await db.address.create({
      data: {
        userId: requester.id,
        label,
        name,
        phone,
        line1,
        line2,
        landmark,
        city,
        state,
        pincode,
        isDefault: Boolean(isDefault),
      },
    });

    return NextResponse.json({ address }, { status: 201 });
  } catch (error) {
    console.error("POST /api/user/addresses error:", error);
    return NextResponse.json(
      { error: "Failed to create address" },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const id = typeof body?.id === "string" ? body.id : null;
    const parsed = addressBody.partial().safeParse(body ?? {});
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid address fields" }, { status: 400 });
    }
    const { label, name, phone, line1, line2, landmark, city, state, pincode, isDefault } = parsed.data;

    if (!id) {
      return NextResponse.json(
        { error: "Address ID is required" },
        { status: 400 }
      );
    }

    const existing = await db.address.findFirst({
      where: { id, userId: requester.id },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Address not found" },
        { status: 404 }
      );
    }

    if (isDefault) {
      await db.address.updateMany({
        where: { userId: requester.id, isDefault: true },
        data: { isDefault: false },
      });
    }

    const address = await db.address.update({
      where: { id },
      data: {
        label,
        name,
        phone,
        line1,
        line2,
        landmark,
        city,
        state,
        pincode,
        isDefault: isDefault ?? undefined,
      },
    });

    return NextResponse.json({ address });
  } catch (error) {
    console.error("PUT /api/user/addresses error:", error);
    return NextResponse.json(
      { error: "Failed to update address" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json(
        { error: "Address ID is required" },
        { status: 400 }
      );
    }

    await db.address.deleteMany({
      where: { id, userId: requester.id },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("DELETE /api/user/addresses error:", error);
    return NextResponse.json(
      { error: "Failed to delete address" },
      { status: 500 }
    );
  }
}
