import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { rateLimitAsync } from "@/lib/rateLimit";
import { sendExpoPush } from "@/lib/push/expoPush";

export async function POST(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
    if (!authCheck.authorized) return authCheck.response!;

    const actorId = authCheck.user!.id;
    const allowed = await rateLimitAsync(`admin-promo-push:${actorId}`, 5, 60 * 60 * 1000);
    if (!allowed) {
      return NextResponse.json(
        { error: "Rate limit exceeded. Max 5 promo pushes per hour." },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => null);
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const message = typeof body?.body === "string" ? body.body.trim() : "";

    if (title.length < 2 || title.length > 80) {
      return NextResponse.json(
        { error: "Title must be between 2 and 80 characters" },
        { status: 400 }
      );
    }
    if (message.length < 2 || message.length > 240) {
      return NextResponse.json(
        { error: "Message body must be between 2 and 240 characters" },
        { status: 400 }
      );
    }

    const tokens = await db.deviceToken.findMany({
      where: {
        user: {
          marketingOptIn: true,
          isActive: true,
        },
      },
      select: { expoPushToken: true },
    });

    if (tokens.length === 0) {
      return NextResponse.json({ success: true, sent: 0, totalTargets: 0 });
    }

    const result = await sendExpoPush(
      tokens.map((t) => ({
        to: t.expoPushToken,
        title,
        body: message,
        sound: "default",
        channelId: "orders",
        data: { type: "promo" },
      }))
    );

    return NextResponse.json({
      success: true,
      sent: result.sent,
      totalTargets: tokens.length,
      removedTokens: result.removedTokens.length,
    });
  } catch (error) {
    console.error("POST /api/admin/push/promo error:", error);
    return NextResponse.json({ error: "Failed to send promo push" }, { status: 500 });
  }
}
