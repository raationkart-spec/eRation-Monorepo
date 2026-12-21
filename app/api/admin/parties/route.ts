import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { createParty } from "@/lib/parties/service";
import { partyBody, partyError } from "@/lib/parties/http";

export async function GET(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const sp = request.nextUrl.searchParams;
    const q = sp.get("q")?.trim();
    const type = sp.get("type");
    const balance = sp.get("balance"); // receive | pay | zero
    const limit = Math.min(Math.max(Number(sp.get("limit")) || 50, 1), 200);
    const cursor = sp.get("cursor");

    const where: Prisma.PartyWhereInput = {};
    if (type === "CUSTOMER") where.type = { in: ["CUSTOMER", "BOTH"] };
    else if (type === "SUPPLIER") where.type = { in: ["SUPPLIER", "BOTH"] };
    if (balance === "receive") where.balance = { gt: 0 };
    else if (balance === "pay") where.balance = { lt: 0 };
    else if (balance === "zero") where.balance = 0;
    if (q) where.OR = [{ name: { contains: q, mode: "insensitive" } }, { phone: { contains: q.replace(/\D/g, "") || "\u0000" } }];

    const [rows, totals] = await Promise.all([
      db.party.findMany({
        where, take: limit + 1, ...(cursor && { cursor: { id: cursor }, skip: 1 }),
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
      Promise.all([
        db.party.aggregate({ where: { balance: { gt: 0 } }, _sum: { balance: true }, _count: true }),
        db.party.aggregate({ where: { balance: { lt: 0 } }, _sum: { balance: true }, _count: true }),
      ]).then(([receive, pay]) => ({
        toReceive: receive._sum.balance ?? 0, toReceiveCount: receive._count,
        toPay: -(pay._sum.balance ?? 0), toPayCount: pay._count,
      })),
    ]);
    const hasMore = rows.length > limit;
    const parties = hasMore ? rows.slice(0, limit) : rows;
    return NextResponse.json({ parties, nextCursor: hasMore ? parties[parties.length - 1].id : null, totals });
  } catch (error) {
    return partyError(error);
  }
}

export async function POST(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const body = partyBody.parse(await request.json());
    const party = await createParty(body, authCheck.user!.id);
    return NextResponse.json({ party }, { status: 201 });
  } catch (error) {
    return partyError(error);
  }
}
