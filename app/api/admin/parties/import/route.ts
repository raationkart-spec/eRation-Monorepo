import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { rateLimitAsync } from "@/lib/rateLimit";
import { commitParties, markExisting, parsePartyWorkbook, summarize } from "@/lib/parties/import";
import { partyError } from "@/lib/parties/http";

export const maxDuration = 60;
const MAX_FILE_SIZE = 5 * 1024 * 1024;

/**
 * Party (khata) import from xlsx: name, phone, type, opening balance (Vyapar "Party" export aliases).
 * multipart/form-data: file=<xlsx>, mode=preview|commit (default preview).
 * Opening balance: positive / "To Collect" = party owes us; negative / "To Pay" / payable column = we owe them.
 * Existing parties (same phone, or same name without phone) are skipped, so a commit is safe to re-run.
 */
export async function POST(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    if (!(await rateLimitAsync(`party-import:${authCheck.user!.id}`, 20, 60_000))) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }
    const form = await request.formData();
    const file = form.get("file");
    const mode = String(form.get("mode") ?? "preview");
    if (mode !== "preview" && mode !== "commit") return NextResponse.json({ error: "mode must be preview or commit" }, { status: 400 });
    if (!(file instanceof File)) return NextResponse.json({ error: "No spreadsheet file provided" }, { status: 400 });
    if (!/\.xlsx?$/i.test(file.name || "")) return NextResponse.json({ error: "Upload an Excel (.xlsx or .xls) file" }, { status: 400 });
    if (file.size > MAX_FILE_SIZE) return NextResponse.json({ error: "File is larger than 5MB" }, { status: 400 });

    const { rows, missingColumns } = parsePartyWorkbook(Buffer.from(await file.arrayBuffer()));
    if (missingColumns.length) {
      return NextResponse.json({ error: `Missing required column: ${missingColumns.join(", ")} (try "Party Name")` }, { status: 400 });
    }
    await markExisting(rows);
    const summary = summarize(rows);
    if (mode === "preview") return NextResponse.json({ mode, summary, rows });

    const result = await commitParties(rows, authCheck.user!.id);
    return NextResponse.json({ mode, summary, ...result, skipped: summary.exists, invalid: summary.errors }, { status: 201 });
  } catch (error) {
    return partyError(error);
  }
}
