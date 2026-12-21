import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { partyBody, partyError } from "@/lib/parties/http";
import { createParty } from "@/lib/parties/service";
import { parseBody, posEndpoint, requirePermission } from "@/lib/pos/operations";

export function GET(request: NextRequest) {
  return posEndpoint(async actor => {
    requirePermission(actor, "pos.sale");
    const q = request.nextUrl.searchParams.get("q")?.trim().slice(0, 120);
    if (!q) return NextResponse.json({ parties: [] });
    const phone = q.replace(/\D/g, "");
    const rows = await db.party.findMany({
      where: { type: { in: ["CUSTOMER", "BOTH"] }, OR: [
        { name: { contains: q, mode: "insensitive" } }, ...(phone ? [{ phone: { contains: phone } }] : []),
      ] },
      select: { id: true, name: true, phone: true, balance: true, creditLimit: true, user: { select: { tokenBalance: true } } },
      orderBy: { name: "asc" }, take: 12,
    });
    return NextResponse.json({ parties: rows.map(({ user, ...party }) => ({ ...party, tokens: user?.tokenBalance ?? 0 })) });
  });
}

export function POST(request: NextRequest) {
  return posEndpoint(async actor => {
    requirePermission(actor, "pos.sale");
    const { name, phone } = await parseBody(request, partyBody.pick({ name: true, phone: true }));
    try {
      const { id, balance, creditLimit } = await createParty({ type: "CUSTOMER", name, phone }, actor.id);
      return NextResponse.json({ party: { id, name, phone, balance, creditLimit, tokens: 0 } }, { status: 201 });
    } catch (error) { return partyError(error); }
  });
}
