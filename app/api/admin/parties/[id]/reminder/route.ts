import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { buildReminder } from "@/lib/parties/service";
import { partyError } from "@/lib/parties/http";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const [party, config] = await Promise.all([
      db.party.findUnique({ where: { id } }),
      db.storeConfig.findUnique({ where: { id: "default" }, select: { storeName: true, upiVpa: true } }),
    ]);
    if (!party) return NextResponse.json({ error: "Party not found" }, { status: 404 });
    if (party.balance <= 0) return NextResponse.json({ error: "Nothing is due from this party" }, { status: 409 });
    return NextResponse.json(buildReminder({
      name: party.name, phone: party.phone, balance: party.balance,
      storeName: config?.storeName ?? "Store", upiVpa: config?.upiVpa,
    }));
  } catch (error) {
    return partyError(error);
  }
}
