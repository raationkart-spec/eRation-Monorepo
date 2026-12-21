import { NextRequest, NextResponse } from "next/server";
import { resolveRequester } from "@/lib/orders/access";
import { rateLimitAsync } from "@/lib/rateLimit";
import { anonymizeUser } from "@/lib/accountDeletion";

/**
 * POST /api/user/delete  { confirm: "DELETE" }
 * Anonymises the caller's account (web session or mobile bearer token).
 */
export async function POST(request: NextRequest) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (requester.role !== "CUSTOMER") {
      return NextResponse.json({ error: "Staff accounts cannot self-delete" }, { status: 403 });
    }

    if (!(await rateLimitAsync(`user-delete:${requester.id}`, 3, 60 * 60 * 1000))) {
      return NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429 });
    }

    const body = await request.json().catch(() => null);
    if (!body || body.confirm !== "DELETE") {
      return NextResponse.json(
        { error: 'Confirmation required: send { "confirm": "DELETE" }' },
        { status: 400 }
      );
    }

    await anonymizeUser(requester.id);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("POST /api/user/delete error:", error);
    return NextResponse.json({ error: "Failed to delete account" }, { status: 500 });
  }
}
