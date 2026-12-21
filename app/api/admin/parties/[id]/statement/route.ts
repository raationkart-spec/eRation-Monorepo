import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { getStatement } from "@/lib/parties/service";
import { statementPdf } from "@/lib/parties/statementPdf";
import { partyError } from "@/lib/parties/http";

/** IST day start for YYYY-MM-DD. */
const istDay = (value: string | null, plusDays = 0) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  return new Date(new Date(`${value}T00:00:00+05:30`).getTime() + plusDays * 86_400_000);
};

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const sp = request.nextUrl.searchParams;
    const from = istDay(sp.get("from"));
    const to = istDay(sp.get("to"), 1); // `to` date is inclusive
    const statement = await getStatement(id, from, to);
    if (sp.get("format") !== "pdf") return NextResponse.json(statement);

    const config = await db.storeConfig.findUnique({ where: { id: "default" }, select: { storeName: true } });
    const pdf = await statementPdf({
      storeName: config?.storeName ?? "Store", partyName: statement.party.name, phone: statement.party.phone,
      from: sp.get("from") ?? undefined, to: sp.get("to") ?? undefined,
      opening: statement.opening, closing: statement.closing, rows: statement.rows,
    });
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="statement-${statement.party.name.replace(/[^a-z0-9]+/gi, "-")}.pdf"`,
      },
    });
  } catch (error) {
    return partyError(error);
  }
}
