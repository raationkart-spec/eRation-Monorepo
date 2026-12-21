import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { sendOwnerDigestEmail } from "@/lib/mailer";
import { storeInfo } from "@/lib/storeInfo";
import { getExpiryBuckets, type ExpiryBatchItem } from "@/lib/expiry/service";
import { istDateStr } from "@/lib/reports/ist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function hasCronSecret(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  return (
    Boolean(secret) &&
    request.headers.get("authorization") === `Bearer ${secret}`
  );
}

function formatRupees(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

function formatQty(item: ExpiryBatchItem): string {
  const qty = item.qtyMilli / 1000;
  return `${item.isLoose ? qty.toFixed(3).replace(/\.?0+$/, "") : qty} ${item.uom}`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function runExpiryAlert() {
  const ownerEmail = process.env.OWNER_EMAIL;
  if (!ownerEmail) {
    return NextResponse.json(
      { error: "OWNER_EMAIL is not configured" },
      { status: 500 }
    );
  }

  try {
    const dateStr = istDateStr(new Date());
    const buckets = await getExpiryBuckets(db);
    const expired = buckets.expired;
    const soon = buckets.le7d;

    if (expired.count === 0 && soon.count === 0) {
      return NextResponse.json({
        success: true,
        date: dateStr,
        skipped: true,
        reason: "No expired or <=7d expiring batches",
      });
    }

    const linesText = [
      `${storeInfo.brandName} Expiry Alert (${dateStr})`,
      "",
      `EXPIRED (${expired.count} batches, ${formatRupees(expired.totalValuePaise)}):`,
      ...expired.items.map(
        (i) =>
          `- ${i.productName} [Batch ${i.batchNo}] | Exp: ${i.expiryDate} | Qty: ${formatQty(i)} | Value: ${formatRupees(i.valuePaise)}`
      ),
      "",
      `EXPIRING WITHIN 7 DAYS (${soon.count} batches, ${formatRupees(soon.totalValuePaise)}):`,
      ...soon.items.map(
        (i) =>
          `- ${i.productName} [Batch ${i.batchNo}] | Exp: ${i.expiryDate} (${i.daysUntilExpiry}d) | Qty: ${formatQty(i)} | Value: ${formatRupees(i.valuePaise)}`
      ),
    ].join("\n");

    const renderRows = (items: ExpiryBatchItem[]) =>
      items
        .map(
          (i) =>
            `<tr>
              <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;">${escapeHtml(i.productName)}</td>
              <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;">${escapeHtml(i.batchNo)}</td>
              <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;">${escapeHtml(i.expiryDate)}</td>
              <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;text-align:right;">${escapeHtml(formatQty(i))}</td>
              <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;text-align:right;">${formatRupees(i.valuePaise)}</td>
            </tr>`
        )
        .join("");

    const html = `
      <div style="font-family:sans-serif;max-width:680px;margin:0 auto;color:#0f172a;">
        <h2 style="margin-bottom:4px;">${escapeHtml(storeInfo.brandName)} — Daily Expiry Alert (${dateStr})</h2>
        <p style="color:#64748b;margin-top:0;">Batches already expired or expiring within the next 7 days.</p>
        <h3 style="color:#b91c1c;">Expired (${expired.count} • ${formatRupees(expired.totalValuePaise)})</h3>
        ${
          expired.count === 0
            ? "<p>None.</p>"
            : `<table style="width:100%;border-collapse:collapse;font-size:13px;">
                <thead><tr style="background:#fef2f2;text-align:left;">
                  <th style="padding:6px 10px;">Product</th><th>Batch</th><th>Expiry</th><th style="text-align:right;">Qty</th><th style="text-align:right;">Cost Value</th>
                </tr></thead>
                <tbody>${renderRows(expired.items)}</tbody>
              </table>`
        }
        <h3 style="color:#c2410c;margin-top:20px;">Expiring ≤ 7 Days (${soon.count} • ${formatRupees(soon.totalValuePaise)})</h3>
        ${
          soon.count === 0
            ? "<p>None.</p>"
            : `<table style="width:100%;border-collapse:collapse;font-size:13px;">
                <thead><tr style="background:#fff7ed;text-align:left;">
                  <th style="padding:6px 10px;">Product</th><th>Batch</th><th>Expiry</th><th style="text-align:right;">Qty</th><th style="text-align:right;">Cost Value</th>
                </tr></thead>
                <tbody>${renderRows(soon.items)}</tbody>
              </table>`
        }
      </div>
    `;

    await sendOwnerDigestEmail(
      ownerEmail,
      `${storeInfo.brandName} Expiry Alert — ${expired.count} expired, ${soon.count} expiring ≤7d (${dateStr})`,
      linesText,
      html
    );

    return NextResponse.json({
      success: true,
      date: dateStr,
      sentTo: ownerEmail,
      expiredCount: expired.count,
      le7dCount: soon.count,
    });
  } catch (error) {
    console.error("Expiry alert cron failed:", error);
    return NextResponse.json(
      { error: "Failed to send expiry alert" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  if (!hasCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return runExpiryAlert();
}

export async function POST(request: NextRequest) {
  if (!hasCronSecret(request)) {
    const authCheck = await assertAuthorizedRoles(["ADMIN"]);
    if (!authCheck.authorized) return authCheck.response!;
  }
  return runExpiryAlert();
}
