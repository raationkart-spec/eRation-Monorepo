import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { storeInfo } from "@/lib/storeInfo";
import { buildCaPackWorkbook, parseMonthBounds } from "@/lib/reports/ca-pack";
import { istDateStr } from "@/lib/reports/ist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;

  const month = req.nextUrl.searchParams.get("month") || istDateStr(new Date()).slice(0, 7);
  try {
    parseMonthBounds(month);
  } catch (e: any) {
    return NextResponse.json({ error: "Invalid month (use YYYY-MM)" }, { status: 400 });
  }

  try {
    const buf = await buildCaPackWorkbook(db, month);
    const slug = storeInfo.brandName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${slug}-ca-pack-${month}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("GET /api/admin/reports/v2/ca-pack error:", error);
    return NextResponse.json({ error: "Failed to generate CA export pack" }, { status: 500 });
  }
}
