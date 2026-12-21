import { NextRequest, NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { db } from "@/lib/db";
import { runReconcile, serializeDrifts } from "@/lib/integrity/reconcile";
import { sendOwnerDigestEmail } from "@/lib/mailer";
import { storeInfo } from "@/lib/storeInfo";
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

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getAlertRecipients(): string[] {
  const raw = [process.env.OWNER_EMAIL, process.env.ALERT_EMAIL]
    .filter(Boolean)
    .flatMap((v) => String(v).split(","))
    .map((v) => v.trim())
    .filter(Boolean);
  return Array.from(new Set(raw));
}

export async function GET(request: NextRequest) {
  if (!hasCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const rows = await runReconcile(db);
    if (rows.length === 0) {
      return NextResponse.json({
        ok: true,
        driftCount: 0,
        drifts: [],
        emailSent: false,
      });
    }

    const drifts = serializeDrifts(rows);
    const dateStr = istDateStr(new Date());

    if (process.env.SENTRY_DSN) {
      Sentry.captureMessage(
        `Ledger integrity drift detected (${drifts.length} rows)`,
        {
          level: "error",
          extra: { date: dateStr, driftCount: drifts.length, drifts },
        }
      );
    }

    const recipients = getAlertRecipients();
    let emailSent = false;
    let emailError: string | undefined;

    if (recipients.length > 0) {
      const subject = `[ALERT] ${storeInfo.brandName} Ledger Integrity Drift (${drifts.length} issues) — ${dateStr}`;
      const text = [
        `${storeInfo.brandName} Nightly Integrity Check (${dateStr})`,
        `Found ${drifts.length} ledger drift(s):`,
        "",
        ...drifts.map(
          (d) =>
            `- [${d.ledger}] ${d.id}: recorded=${d.recorded}, expected=${d.expected}`
        ),
      ].join("\n");

      const tableRows = drifts
        .map(
          (d) =>
            `<tr>
              <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;font-weight:600;">${escapeHtml(d.ledger)}</td>
              <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;font-family:monospace;">${escapeHtml(d.id)}</td>
              <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;">${escapeHtml(d.recorded)}</td>
              <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;">${escapeHtml(d.expected)}</td>
            </tr>`
        )
        .join("");

      const html = `
        <div style="font-family:sans-serif;max-width:680px;margin:0 auto;color:#0f172a;">
          <h2 style="color:#b91c1c;margin-bottom:4px;">${escapeHtml(storeInfo.brandName)} — Ledger Integrity Drift (${dateStr})</h2>
          <p style="color:#475569;margin-top:0;">Detected ${drifts.length} discrepancy row(s) during the nightly reconcile check.</p>
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead>
              <tr style="background:#fef2f2;text-align:left;">
                <th style="padding:8px 10px;border-bottom:2px solid #fecaca;">Ledger</th>
                <th style="padding:8px 10px;border-bottom:2px solid #fecaca;">Record ID</th>
                <th style="padding:8px 10px;border-bottom:2px solid #fecaca;text-align:right;">Recorded</th>
                <th style="padding:8px 10px;border-bottom:2px solid #fecaca;text-align:right;">Expected</th>
              </tr>
            </thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>
      `;

      try {
        await sendOwnerDigestEmail(recipients.join(","), subject, text, html);
        emailSent = true;
      } catch (err) {
        emailError = err instanceof Error ? err.message : "Failed to send alert email";
        console.error("GET /api/cron/integrity email error:", err);
      }
    }

    return NextResponse.json({
      ok: false,
      driftCount: drifts.length,
      drifts,
      emailSent,
      ...(emailError ? { emailError } : {}),
    });
  } catch (error) {
    console.error("GET /api/cron/integrity error:", error);
    if (process.env.SENTRY_DSN) {
      Sentry.captureException(error);
    }
    return NextResponse.json(
      { error: "Integrity check failed" },
      { status: 500 }
    );
  }
}
