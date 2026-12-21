import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { allocateFifo, updateParty } from "@/lib/parties/service";
import { partyBody, partyError } from "@/lib/parties/http";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const party = await db.party.findUnique({ where: { id }, include: { user: { select: { id: true, name: true, email: true } } } });
    if (!party) return NextResponse.json({ error: "Party not found" }, { status: 404 });

    const [sales, purchases, payments, received] = await Promise.all([
      db.order.findMany({
        where: { partyId: id, type: "SALE", status: { not: "CANCELLED" } }, orderBy: { createdAt: "asc" }, take: 500,
        select: { id: true, invoiceNumber: true, orderNumber: true, total: true, dueAmount: true, createdAt: true },
      }),
      db.purchase.findMany({
        where: { supplierId: id, status: "POSTED" }, orderBy: { createdAt: "desc" }, take: 100,
        select: { id: true, docNumber: true, billNo: true, billDate: true, total: true, paid: true },
      }),
      db.partyLedgerEntry.findMany({
        where: { partyId: id, type: { in: ["PAYMENT_IN", "PAYMENT_OUT"] } }, orderBy: { createdAt: "desc" }, take: 100,
        select: { id: true, type: true, debit: true, credit: true, note: true, createdAt: true },
      }),
      db.partyLedgerEntry.aggregate({ where: { partyId: id, type: { in: ["PAYMENT_IN", "SALE_RETURN"] } }, _sum: { credit: true } }),
    ]);
    // Credit sales only (khata bills), settled oldest-first by money received.
    const credit = sales.filter((o) => o.dueAmount > 0).map((o) => ({ ...o, amount: o.dueAmount }));
    const bills = allocateFifo(credit, received._sum.credit ?? 0).reverse();
    return NextResponse.json({ party, bills, purchases, payments });
  } catch (error) {
    return partyError(error);
  }
}

export async function PUT(request: NextRequest, { params }: Ctx) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER"]);
  if (!authCheck.authorized) return authCheck.response!;
  try {
    const { id } = await params;
    const body = partyBody.partial().parse(await request.json());
    return NextResponse.json({ party: await updateParty(id, body, authCheck.user!.id) });
  } catch (error) {
    return partyError(error);
  }
}
