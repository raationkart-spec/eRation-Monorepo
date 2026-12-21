import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveRequester } from "@/lib/orders/access";
import { isValidExpoPushToken } from "@/lib/push/expoPush";

const ALLOWED_PLATFORMS = new Set(["android", "ios", "web"]);

export async function POST(request: NextRequest) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const expoPushToken = typeof body?.expoPushToken === "string" ? body.expoPushToken.trim() : "";
    const platform = typeof body?.platform === "string" ? body.platform.trim().toLowerCase() : "android";

    if (!isValidExpoPushToken(expoPushToken)) {
      return NextResponse.json({ error: "Invalid expoPushToken" }, { status: 400 });
    }
    if (!ALLOWED_PLATFORMS.has(platform)) {
      return NextResponse.json({ error: "Invalid platform" }, { status: 400 });
    }

    const now = new Date();
    const record = await db.deviceToken.upsert({
      where: { expoPushToken },
      update: {
        userId: requester.id,
        platform,
        lastSeenAt: now,
      },
      create: {
        userId: requester.id,
        expoPushToken,
        platform,
        lastSeenAt: now,
      },
      select: { id: true, expoPushToken: true, platform: true, lastSeenAt: true },
    });

    return NextResponse.json({ success: true, deviceToken: record });
  } catch (error) {
    console.error("POST /api/user/device-token error:", error);
    return NextResponse.json({ error: "Failed to register device token" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const tokenFromBody = typeof body?.expoPushToken === "string" ? body.expoPushToken.trim() : "";
    const tokenFromQuery = new URL(request.url).searchParams.get("expoPushToken")?.trim() ?? "";
    const expoPushToken = tokenFromBody || tokenFromQuery;

    if (expoPushToken) {
      await db.deviceToken.deleteMany({
        where: {
          userId: requester.id,
          expoPushToken,
        },
      });
    } else {
      await db.deviceToken.deleteMany({
        where: { userId: requester.id },
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("DELETE /api/user/device-token error:", error);
    return NextResponse.json({ error: "Failed to remove device token" }, { status: 500 });
  }
}
