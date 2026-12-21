import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { createParty } from "@/lib/parties/service";
import { postPurchase, updateDraft } from "@/lib/purchasing/service";
import { createPurchaseOrder, receivePurchaseOrder } from "@/lib/purchasing/orders";
import { evaluateReorder, getReorderSuggestions } from "@/lib/purchasing/reorder";
import { markUnavailable, packOrder, scanPick } from "@/lib/fulfilment/pick";
import { assignRider, markDelivered, recordRiderDeposit, riderOrders, riderPending } from "@/lib/fulfilment/rider";
import { FulfilmentError } from "@/lib/fulfilment/errors";
import { riderCod } from "@/lib/reports/definitions/rider-cod";

const testId = vi.hoisted(() => `pof-${crypto.randomUUID().slice(0, 8)}`);
const requesterMock = vi.hoisted(() => ({ current: null as null | { id: string; role: string; isStaff: boolean } }));

vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return { db: new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL }) };
});
vi.mock("@/lib/orders/access", () => ({ resolveRequester: async () => requesterMock.current }));

const url = process.env.TEST_DATABASE_URL;
const safe = !!url && !/prod/i.test(url) && /localhost|127\.0\.0\.1|test/i.test(url);

describe("reorder maths (pure)", () => {
  const base = { reorderLevelMilli: null, reorderQtyMilli: null, avgDailyMilli: 0, stepMilli: 1000, coverDays: 7, leadDays: 2 };
  it("flags items at or below the reorder level and uses reorderQty", () => {
    const d = evaluateReorder({ ...base, stockMilli: 5_000, reorderLevelMilli: 5_000, reorderQtyMilli: 24_000 });
    expect(d).toMatchObject({ reorder: true, reason: "BELOW_LEVEL", suggestedQtyMilli: 24_000 });
    expect(evaluateReorder({ ...base, stockMilli: 5_001, reorderLevelMilli: 5_000 }).reorder).toBe(false);
  });
  it("flags < N days of cover; qty = avg × (N + lead) − stock rounded up to the step", () => {
    // 3 units/day, 10 in stock = 3.3 days < 7. Needs 3 × 9 − 10 = 17 units.
    const d = evaluateReorder({ ...base, stockMilli: 10_000, avgDailyMilli: 3_000 });
    expect(d).toMatchObject({ reorder: true, reason: "LOW_COVER", suggestedQtyMilli: 17_000 });
    // loose item with 500 g step: needs 2.3 kg × 9 − 4 kg = 16.7 kg → 17 kg? step 0.5 → 17.0
    const loose = evaluateReorder({ ...base, stockMilli: 4_000, avgDailyMilli: 2_300, stepMilli: 500 });
    expect(loose.suggestedQtyMilli).toBe(17_000);
    // fractional cover shortfall rounds UP to the step
    expect(evaluateReorder({ ...base, stockMilli: 1_000, avgDailyMilli: 1_050, stepMilli: 1000 }).suggestedQtyMilli).toBe(9_000);
    expect(evaluateReorder({ ...base, stockMilli: 40_000, avgDailyMilli: 3_000 }).reorder).toBe(false);
  });
});

describe.skipIf(!safe)("Purchase orders and fulfilment on PostgreSQL", () => {
  const phone = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
  const product = (extra: Record<string, unknown> = {}) =>
    db.product.create({
      data: {
        name: `${testId} item ${randomUUID().slice(0, 4)}`, slug: `${testId}-${randomUUID()}`, categorySlug: testId,
        unit: "1 pc", mrp: 10_000, price: 9_000, emoji: "📦", tags: [], stockMilli: 50_000, ...extra,
      },
    });
  let seq = 0;
  const makeOrder = async (lines: { productId: string; qtyMilli: number; price: number }[], extra: Record<string, unknown> = {}) => {
    const subtotal = lines.reduce((s, l) => s + Math.round((l.price * l.qtyMilli) / 1000), 0);
    const deliveryFee = 2900;
    return db.order.create({
      data: {
        orderNumber: `${testId}-${++seq}`, channel: "ONLINE_MOBILE", customerName: "Cust", customerPhone: "9000000000",
        addressLine: "1 Test Road", status: "CONFIRMED", subtotal, deliveryFee, total: subtotal + deliveryFee, ...extra,
        items: {
          create: lines.map((l) => ({
            productId: l.productId, name: "line", unit: "1 pc", emoji: "📦", price: l.price, mrp: l.price,
            quantity: Math.ceil(l.qtyMilli / 1000), qtyMilli: l.qtyMilli, subtotal: Math.round((l.price * l.qtyMilli) / 1000),
          })),
        },
      },
      include: { items: true },
    });
  };
  let actor: string;
  const newRider = (n: string) => db.user.create({ data: { email: `${testId}-${n}@example.com`, name: `${testId} ${n}`, role: "RIDER" } });

  beforeAll(async () => {
    await db.category.create({ data: { slug: testId, name: "POF tests", emoji: "📦" } });
    actor = (await db.user.create({ data: { email: `${testId}-admin@example.com`, role: "ADMIN" } })).id;
  });

  afterAll(async () => {
    const users = await db.user.findMany({ where: { email: { startsWith: testId } }, select: { id: true } });
    const uids = users.map((u) => u.id);
    const parties = await db.party.findMany({ where: { name: { startsWith: testId } }, select: { id: true } });
    const pids = parties.map((p) => p.id);
    await db.cashbookEntry.deleteMany({ where: { OR: [{ refId: { in: uids } }, { note: { contains: testId } }, { refType: "ORDER", note: { contains: testId } }] } });
    await db.cashbookEntry.deleteMany({ where: { actorId: { in: uids } } });
    await db.stockMovement.deleteMany({ where: { product: { categorySlug: testId } } });
    await db.order.deleteMany({ where: { orderNumber: { startsWith: testId } } });
    await db.partyLedgerEntry.deleteMany({ where: { partyId: { in: pids } } });
    await db.purchase.deleteMany({ where: { supplierId: { in: pids } } });
    await db.purchaseOrder.deleteMany({ where: { supplierId: { in: pids } } });
    await db.batch.deleteMany({ where: { product: { categorySlug: testId } } });
    await db.product.deleteMany({ where: { categorySlug: testId } });
    await db.party.deleteMany({ where: { id: { in: pids } } });
    await db.user.deleteMany({ where: { id: { in: uids } } });
    await db.category.deleteMany({ where: { slug: testId } });
    await db.$disconnect();
  });

  it("builds reorder suggestions grouped by preferred supplier", async () => {
    const supplier = await createParty({ type: "SUPPLIER", name: `${testId} sup A`, phone: phone() });
    const lowByLevel = await product({ stockMilli: 3_000, reorderLevelMilli: 5_000, reorderQtyMilli: 20_000, preferredSupplierId: supplier.id, costPrice: 4_000 });
    const lowByCover = await product({ stockMilli: 6_000, preferredSupplierId: supplier.id });
    const fine = await product({ stockMilli: 100_000, preferredSupplierId: supplier.id });
    const orphan = await product({ stockMilli: 1_000, reorderLevelMilli: 2_000 });
    // lowByCover sells 30 units over the window: 1 / day, 6 days of cover < 7 days
    await makeOrder([{ productId: lowByCover.id, qtyMilli: 30_000, price: 9_000 }, { productId: fine.id, qtyMilli: 1_000, price: 9_000 }], { status: "DELIVERED" });

    const { groups } = await getReorderSuggestions({ coverDays: 7, leadDays: 2 });
    const group = groups.find((g) => g.supplierId === supplier.id)!;
    const byId = new Map(group.lines.map((l) => [l.productId, l]));
    expect(byId.get(lowByLevel.id)).toMatchObject({ reason: "BELOW_LEVEL", suggestedQtyMilli: 20_000, rate: 4_000 });
    // avg 1 unit/day × (7+2) − 6 = 3 units
    expect(byId.get(lowByCover.id)).toMatchObject({ reason: "LOW_COVER", suggestedQtyMilli: 3_000 });
    expect(byId.has(fine.id)).toBe(false);
    const none = groups.find((g) => g.supplierId === null)!;
    expect(none.lines.some((l) => l.productId === orphan.id)).toBe(true);
  });

  it("receives a PO partially, then fully, through normal purchase posting", async () => {
    const supplier = await createParty({ type: "SUPPLIER", name: `${testId} sup B`, phone: phone() });
    const p = await product({ stockMilli: 0 });
    const po = await createPurchaseOrder({ supplierId: supplier.id, items: [{ productId: p.id, qtyMilli: 10_000, rate: 5_000 }] });
    expect(po.docNumber).toMatch(/^PO\//);
    expect(po.status).toBe("DRAFT");

    const draft = await receivePurchaseOrder(po.id);
    expect(draft.items).toHaveLength(1);
    expect(draft.items[0]).toMatchObject({ qtyMilli: 10_000, rate: 5_000 });
    // calling receive again re-uses the open draft
    expect((await receivePurchaseOrder(po.id)).id).toBe(draft.id);

    // supplier only delivered 4 units
    await updateDraft(draft.id, {
      supplierId: supplier.id, billNo: "B-1", billDate: "2026-12-24", items: [{ productId: p.id, qtyMilli: 4_000, rate: 5_000 }],
    });
    await postPurchase(draft.id, { actorId: actor });
    const afterFirst = await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id }, include: { items: true } });
    expect(afterFirst.status).toBe("PARTIAL");
    expect(afterFirst.items[0].receivedQtyMilli).toBe(4_000);
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).stockMilli).toBe(4_000);

    const second = await receivePurchaseOrder(po.id);
    expect(second.id).not.toBe(draft.id);
    expect(second.items[0].qtyMilli).toBe(6_000); // only the outstanding qty
    await postPurchase(second.id, { actorId: actor });
    const done = await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id }, include: { items: true } });
    expect(done.status).toBe("RECEIVED");
    expect(done.items[0].receivedQtyMilli).toBe(10_000);
    await expect(receivePurchaseOrder(po.id)).rejects.toThrow(/fully received/);
  });

  it("rejects a wrong scan loudly and ticks off the right one", async () => {
    const a = await product({ rackLocation: "B2" });
    const b = await product({ rackLocation: "A1" });
    const stranger = await product();
    await db.productBarcode.createMany({ data: [
      { productId: a.id, code: `${testId}-A` }, { productId: b.id, code: `${testId}-B`, unitMultiplierMilli: 1000 },
      { productId: stranger.id, code: `${testId}-S` },
    ] });
    const order = await makeOrder([{ productId: a.id, qtyMilli: 2_000, price: 5_000 }, { productId: b.id, qtyMilli: 1_000, price: 2_000 }]);

    await expect(scanPick(order.id, `${testId}-S`, actor)).rejects.toMatchObject({ status: 422, code: "WRONG_ITEM" });
    await expect(scanPick(order.id, "0000-nope", actor)).rejects.toMatchObject({ code: "UNKNOWN_BARCODE" });
    await expect(packOrder(order.id, actor)).rejects.toMatchObject({ code: "INCOMPLETE" });

    expect(await scanPick(order.id, `${testId}-A`, actor)).toMatchObject({ pickedQtyMilli: 1_000, done: false });
    expect(await scanPick(order.id, `${testId}-A`, actor)).toMatchObject({ pickedQtyMilli: 2_000, done: true });
    await expect(scanPick(order.id, `${testId}-A`, actor)).rejects.toMatchObject({ code: "ALREADY_PICKED" });
    await scanPick(order.id, `${testId}-B`, actor);
    const packed = await packOrder(order.id, actor);
    expect(packed.status).toBe("PACKED");
    // a packed order is closed for picking
    await expect(scanPick(order.id, `${testId}-B`, actor)).rejects.toMatchObject({ code: "NOT_PICKABLE" });
  });

  it("recomputes stock and totals when a line is out of stock or short", async () => {
    const a = await product({ stockMilli: 10_000 });
    const b = await product({ stockMilli: 10_000 });
    const c = await product({ stockMilli: 10_000, isLoose: true, qtyStepMilli: 100 });
    await db.productBarcode.create({ data: { productId: c.id, code: `${testId}-LOOSE` } });
    // stock was already deducted at order time
    const order = await makeOrder([
      { productId: a.id, qtyMilli: 3_000, price: 10_000 }, { productId: b.id, qtyMilli: 1_000, price: 5_000 },
      { productId: c.id, qtyMilli: 2_000, price: 6_000 },
    ]);
    expect(order.subtotal).toBe(30_000 + 5_000 + 12_000);
    const [lineA, lineB, lineC] = ["a", "b", "c"].map((_, i) => order.items[i]);

    const reduced = await markUnavailable(order.id, lineA.id, 1_000, actor);
    expect(reduced.callCustomer).toBe(true);
    expect((await db.product.findUniqueOrThrow({ where: { id: a.id } })).stockMilli).toBe(12_000);
    expect(reduced.order.subtotal).toBe(10_000 + 5_000 + 12_000);
    expect(reduced.order.total).toBe(27_000 + 2_900);

    const removed = await markUnavailable(order.id, lineB.id, 0, actor);
    expect(removed.order.items).toHaveLength(2);
    expect((await db.product.findUniqueOrThrow({ where: { id: b.id } })).stockMilli).toBe(11_000);
    expect(removed.order.total).toBe(22_000 + 2_900);

    // loose weighed 1.5 kg instead of 2 kg: reduces line and total
    await expect(scanPick(order.id, `${testId}-LOOSE`, actor)).rejects.toMatchObject({ code: "WEIGHT_REQUIRED" });
    await expect(scanPick(order.id, `${testId}-LOOSE`, actor, 2_500)).rejects.toMatchObject({ code: "OVER_QTY" });
    const weighed = await scanPick(order.id, `${testId}-LOOSE`, actor, 1_500);
    expect(weighed).toMatchObject({ done: true, qtyMilli: 1_500, orderTotal: 10_000 + 9_000 + 2_900 });
    expect((await db.product.findUniqueOrThrow({ where: { id: c.id } })).stockMilli).toBe(10_500);

    const fresh = await db.order.findUniqueOrThrow({ where: { id: order.id }, include: { statusHistory: true } });
    expect(fresh.notes).toContain("CALL CUSTOMER");
    expect(fresh.statusHistory.some((h) => /CALL CUSTOMER/.test(h.note ?? ""))).toBe(true);
    const moves = await db.stockMovement.findMany({ where: { referenceId: order.id } });
    expect(moves.reduce((s, m) => s + m.deltaMilli, 0)).toBe(2_000 + 1_000 + 500);

    // the last line cannot be removed: cancel the order instead
    const only = await makeOrder([{ productId: a.id, qtyMilli: 1_000, price: 1_000 }]);
    await expect(markUnavailable(only.id, only.items[0].id, 0, actor)).rejects.toMatchObject({ code: "LAST_LINE" });
  });

  it("rider delivery creates a Payment, moves the order, and posts UPI to the cash book", async () => {
    const rider = await newRider("r1");
    const p = await product();
    const cashOrder = await makeOrder([{ productId: p.id, qtyMilli: 1_000, price: 10_000 }], { status: "PACKED" });
    const upiOrder = await makeOrder([{ productId: p.id, qtyMilli: 2_000, price: 10_000 }], { status: "PACKED" });
    await assignRider(cashOrder.id, rider.id, actor, true);
    await assignRider(upiOrder.id, rider.id, actor, true);
    expect((await db.order.findUniqueOrThrow({ where: { id: cashOrder.id } })).status).toBe("OUT_FOR_DELIVERY");

    const upiBefore = await db.cashbookEntry.count({ where: { account: "UPI", note: { contains: upiOrder.orderNumber } } });
    const cash = await markDelivered(cashOrder.id, rider.id, { method: "CASH" });
    expect(cash.order.status).toBe("DELIVERED");
    expect(cash.assignment).toMatchObject({ codCollected: cashOrder.total, codMethod: "CASH" });
    const pay = await db.payment.findMany({ where: { orderId: cashOrder.id } });
    expect(pay).toHaveLength(1);
    expect(pay[0]).toMatchObject({ amount: cashOrder.total, method: "CASH", status: "COLLECTED", recordedById: rider.id });
    // cash does not hit the cash book until deposited
    expect(await db.cashbookEntry.count({ where: { refType: "ORDER", refId: cashOrder.id } })).toBe(0);

    await markDelivered(upiOrder.id, rider.id, { method: "UPI", reference: "UTR123" });
    const entries = await db.cashbookEntry.findMany({ where: { refType: "ORDER", refId: upiOrder.id } });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ account: "UPI", direction: "IN", amount: upiOrder.total });
    expect(upiBefore).toBe(0);

    // idempotent: no second payment
    const again = await markDelivered(upiOrder.id, rider.id, { method: "UPI" });
    expect(again.alreadyDelivered).toBe(true);
    expect(await db.payment.count({ where: { orderId: upiOrder.id } })).toBe(1);
    expect(await db.cashbookEntry.count({ where: { refType: "ORDER", refId: upiOrder.id } })).toBe(1);

    // an order that is not out for delivery cannot be delivered
    const stuck = await makeOrder([{ productId: p.id, qtyMilli: 1_000, price: 1_000 }], { status: "PACKED" });
    await assignRider(stuck.id, rider.id, actor, false);
    await expect(markDelivered(stuck.id, rider.id, { method: "CASH" })).rejects.toMatchObject({ code: "BAD_STATE" });
  });

  it("books rider deposits into the cash drawer and marks assignments deposited", async () => {
    const rider = await newRider("r2");
    const p = await product();
    const terminal = await db.terminal.create({ data: { name: `${testId} T`, deviceFingerprint: `${testId}-fp` } });
    const shift = await db.shift.create({ data: { terminalId: terminal.id, cashierId: actor, openingFloat: 0 } });
    const o1 = await makeOrder([{ productId: p.id, qtyMilli: 1_000, price: 10_000 }], { status: "OUT_FOR_DELIVERY" });
    const o2 = await makeOrder([{ productId: p.id, qtyMilli: 1_000, price: 20_000 }], { status: "OUT_FOR_DELIVERY" });
    for (const o of [o1, o2]) await db.deliveryAssignment.create({ data: { orderId: o.id, riderId: rider.id } });
    await markDelivered(o1.id, rider.id, { method: "CASH" });
    await markDelivered(o2.id, rider.id, { method: "CASH" });
    const owed = o1.total + o2.total;
    expect(await riderPending(db, rider.id)).toEqual({ collected: owed, deposited: 0, pending: owed });

    await expect(recordRiderDeposit(rider.id, owed + 1, actor, shift.id)).rejects.toMatchObject({ code: "OVER_DEPOSIT" });
    const first = await recordRiderDeposit(rider.id, o1.total, actor, shift.id);
    expect(first.marked).toBe(1);
    const entry = await db.cashbookEntry.findUniqueOrThrow({ where: { id: first.entry.id } });
    expect(entry).toMatchObject({ account: "CASH_DRAWER", direction: "IN", type: "RIDER_COD_DEPOSIT", amount: o1.total, shiftId: shift.id });
    expect((await db.shift.findUniqueOrThrow({ where: { id: shift.id } })).expectedCash).toBe(o1.total);
    expect((await db.deliveryAssignment.findUniqueOrThrow({ where: { orderId: o1.id } })).depositedAt).not.toBeNull();
    expect((await db.deliveryAssignment.findUniqueOrThrow({ where: { orderId: o2.id } })).depositedAt).toBeNull();

    // partial deposit of the second order keeps it pending but reduces what is owed
    await recordRiderDeposit(rider.id, 1_000, actor, shift.id);
    expect((await riderPending(db, rider.id)).pending).toBe(o2.total - 1_000);
    const last = await recordRiderDeposit(rider.id, o2.total - 1_000, actor, shift.id);
    expect(last.remaining).toBe(0);
    expect((await db.deliveryAssignment.findUniqueOrThrow({ where: { orderId: o2.id } })).depositedAt).not.toBeNull();

    const now = new Date();
    const rows = await riderCod.run(db as never, {
      from: "2020-01-01", to: "2099-01-01", start: new Date(now.getTime() - 86_400_000), endExclusive: new Date(now.getTime() + 86_400_000),
    });
    const mine = rows.find((r) => r.rider === `${testId} r2`)!;
    expect(mine).toMatchObject({ deliveries: 2, cashCollected: owed, deposited: owed, pending: 0, upiCollected: 0 });
    await db.cashbookEntry.deleteMany({ where: { shiftId: shift.id } });
    await db.deliveryAssignment.updateMany({ where: { riderId: rider.id }, data: { depositShiftId: null } });
    await db.shift.delete({ where: { id: shift.id } });
    await db.terminal.delete({ where: { id: terminal.id } });
  });

  it("never lets a rider see or deliver another rider's orders", async () => {
    const r1 = await newRider("r3");
    const r2 = await newRider("r4");
    const p = await product();
    const mine = await makeOrder([{ productId: p.id, qtyMilli: 1_000, price: 1_000 }], { status: "OUT_FOR_DELIVERY" });
    const theirs = await makeOrder([{ productId: p.id, qtyMilli: 1_000, price: 1_000 }], { status: "OUT_FOR_DELIVERY" });
    await db.deliveryAssignment.create({ data: { orderId: mine.id, riderId: r1.id } });
    await db.deliveryAssignment.create({ data: { orderId: theirs.id, riderId: r2.id } });

    const list = await riderOrders(r1.id);
    expect(list.assignments.map((a) => a.orderId)).toEqual([mine.id]);
    await expect(markDelivered(theirs.id, r1.id, { method: "CASH" })).rejects.toBeInstanceOf(FulfilmentError);
    await expect(markDelivered(theirs.id, r1.id, { method: "CASH" })).rejects.toMatchObject({ status: 404 });
    expect((await db.order.findUniqueOrThrow({ where: { id: theirs.id } })).status).toBe("OUT_FOR_DELIVERY");
    await expect(assignRider(mine.id, actor, actor)).rejects.toMatchObject({ status: 422 }); // not a rider

    // HTTP layer: the role comes from the DB-resolved requester, so a customer is refused
    const { GET } = await import("@/app/api/rider/orders/route");
    requesterMock.current = { id: actor, role: "CUSTOMER", isStaff: false };
    expect((await GET(new NextRequest("http://localhost/api/rider/orders"))).status).toBe(403);
    requesterMock.current = null;
    expect((await GET(new NextRequest("http://localhost/api/rider/orders"))).status).toBe(401);
    requesterMock.current = { id: r1.id, role: "RIDER", isStaff: false };
    const res = await GET(new NextRequest("http://localhost/api/rider/orders"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.assignments.map((a: { orderId: string }) => a.orderId)).toEqual([mine.id]);
  });
});
