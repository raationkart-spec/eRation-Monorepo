import { NextRequest, NextResponse } from "next/server";
import { resolveRequester } from "@/lib/orders/access";
import { db } from "@/lib/db";

export async function GET(request: NextRequest) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const user = await db.user.findUnique({
      where: { id: requester.id },
      select: { id: true, name: true, email: true, phone: true, marketingOptIn: true },
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    return NextResponse.json({ user });
  } catch (error) {
    console.error("GET /api/user/profile error:", error);
    return NextResponse.json(
      { error: "Failed to fetch profile" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const hasName = body?.name !== undefined;
    const hasMarketingOptIn = typeof body?.marketingOptIn === "boolean";

    if (!hasName && !hasMarketingOptIn) {
      return NextResponse.json(
        { error: "No valid fields to update" },
        { status: 400 }
      );
    }

    const data: { name?: string; marketingOptIn?: boolean } = {};

    if (hasName) {
      const rawName = typeof body?.name === "string" ? body.name.trim() : "";
      if (rawName.length < 2 || rawName.length > 60) {
        return NextResponse.json(
          { error: "Name must be between 2 and 60 characters" },
          { status: 400 }
        );
      }
      data.name = rawName;
    }

    if (hasMarketingOptIn) {
      data.marketingOptIn = body.marketingOptIn;
    }

    const updated = await db.user.update({
      where: { id: requester.id },
      data,
      select: { id: true, name: true, email: true, phone: true, marketingOptIn: true },
    });

    return NextResponse.json({ success: true, user: updated });
  } catch (error) {
    console.error("PATCH /api/user/profile error:", error);
    return NextResponse.json(
      { error: "Failed to update profile" },
      { status: 500 }
    );
  }
}
