import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { sendOwnerDigestEmail } from "@/lib/mailer";
import { storeInfo } from "@/lib/storeInfo";
import {
  buildOwnerDigest,
  formatDigestEmailHtml,
  formatDigestWhatsAppText,
} from "@/lib/reports/owner-digest";
import { istDateStr } from "@/lib/reports/ist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function hasCronSecret(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && request.headers.get("authorization") === `Bearer ${secret}`;
}

async function runDigest() {
  const ownerEmail = process.env.OWNER_EMAIL;
  if (!ownerEmail) {
    return NextResponse.json({ error: "OWNER_EMAIL is not configured" }, { status: 500 });
  }
  try {
    const dateStr = istDateStr(new Date());
    const digest = await buildOwnerDigest(db, dateStr, storeInfo.brandName);
    const text = formatDigestWhatsAppText(digest);
    const html = formatDigestEmailHtml(digest);
    await sendOwnerDigestEmail(
      ownerEmail,
      `${storeInfo.brandName} Daily Digest — ${dateStr}`,
      text,
      html
    );
    return NextResponse.json({ success: true, date: dateStr, sentTo: ownerEmail });
  } catch (error) {
    console.error("Owner digest cron failed:", error);
    return NextResponse.json({ error: "Failed to send owner digest" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  if (!hasCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return runDigest();
}

export async function POST(request: NextRequest) {
  if (!hasCronSecret(request)) {
    const authCheck = await assertAuthorizedRoles(["ADMIN"]);
    if (!authCheck.authorized) return authCheck.response!;
  }
  return runDigest();
}
