import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { storeInfo } from "@/lib/storeInfo";
import { getReport } from "@/lib/reports/registry";
import { executeReport, parseReportParams, ReportParamError } from "@/lib/reports/run";
import { toCsv } from "@/lib/reports/exporters/csv";
import { toXlsx } from "@/lib/reports/exporters/xlsx";
import { toPdf } from "@/lib/reports/exporters/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FORMATS = ["json", "xlsx", "pdf", "csv"] as const;

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const def = getReport(id);
  if (!def) return NextResponse.json({ error: "Unknown report" }, { status: 404 });

  const authCheck = await assertAuthorizedRoles(def.roles ?? ["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  // def.requiredPermission: hook for the future permission system (checked here once it exists).

  const q = Object.fromEntries(req.nextUrl.searchParams.entries());
  const format = (q.format ?? "json") as (typeof FORMATS)[number];
  if (!FORMATS.includes(format)) return NextResponse.json({ error: "Invalid format" }, { status: 400 });

  try {
    const p = parseReportParams(def, q);
    const result = await executeReport(def, db, p);
    if (format === "json") return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });

    const cols = def.columns;
    const meta = {
      title: def.title,
      storeName: storeInfo.brandName,
      from: result.from,
      to: result.to,
      generatedAt: new Date(result.generatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
    };
    const base = `${storeInfo.brandName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${def.id}-${result.from}_${result.to}`;
    let body: BodyInit;
    let type: string;
    if (format === "xlsx") {
      body = new Uint8Array(toXlsx(meta, cols, result.rows, result.totals));
      type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    } else if (format === "pdf") {
      body = new Uint8Array(await toPdf(meta, cols, result.rows, result.totals));
      type = "application/pdf";
    } else {
      body = toCsv(cols, result.rows, result.totals);
      type = "text/csv; charset=utf-8";
    }
    return new NextResponse(body, {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `attachment; filename="${base}.${format}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof ReportParamError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error("report error", id, e);
    return NextResponse.json({ error: "Failed to generate report" }, { status: 500 });
  }
}
