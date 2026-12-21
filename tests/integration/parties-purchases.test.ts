import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { createParty, recordPayment, getStatement, updateParty } from "@/lib/parties/service";
import { cancelPurchase, createDraft, postPurchase, postPurchaseReturn, PurchaseError } from "@/lib/purchasing/service";
import { postOpeningStock } from "@/lib/inventory/opening";

const testId = vi.hoisted(() => `pp-${crypto.randomUUID().slice(0, 8)}`);

vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return { db: new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL }) };
});

const url = process.env.TEST_DATABASE_URL;
const safe = !!url && !/prod/i.test(url) && /localhost|127\.0\.0\.1|test/i.test(url);

describe.skipIf(!safe)("Parties and purchases on PostgreSQL", () => {
  const phones: string[] = [];
  const phone = () => {
    const p = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
    phones.push(p);
    return p;
  };
  const product = async (extra: Record<string, unknown> = {}) =>
    db.product.create({
      data: {
        name: `${testId} item ${randomUUID().slice(0, 4)}`, slug: `${testId}-${randomUUID()}`, categorySlug: testId,
        unit: "1 pc", mrp: 10_000, price: 9_000, emoji: "📦", tags: [], ...extra,
      },
    });
  const supplier = (extra = {}) => createParty({ type: "SUPPLIER", name: `${testId} supplier`, phone: phone(), ...extra });

  beforeAll(async () => {
    await db.category.create({ data: { slug: testId, name: "PP tests", emoji: "📦" } });
  });

  afterAll(async () => {
    const parties = await db.party.findMany({ where: { name: { startsWith: testId } }, select: { id: true } });
    const ids = parties.map((p) => p.id);
    await db.cashbookEntry.deleteMany({ where: { note: { contains: testId } } });
    await db.cashbookEntry.deleteMany({ where: { refType: { in: ["PARTY_PAYMENT_IN", "PARTY_PAYMENT_OUT", "PURCHASE", "PURCHASE_RETURN", "PURCHASE_CANCEL"] }, refId: { startsWith: testId } } });
    await db.stockMovement.deleteMany({ where: { product: { categorySlug: testId } } });
    await db.purchaseReturn.deleteMany({ where: { purchase: { supplierId: { in: ids } } } });
    await db.purchase.deleteMany({ where: { supplierId: { in: ids } } });
    await db.batch.deleteMany({ where: { product: { categorySlug: testId } } });
    await db.product.deleteMany({ where: { categorySlug: testId } });
    await db.partyLedgerEntry.deleteMany({ where: { partyId: { in: ids } } });
    await db.party.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { email: { startsWith: testId } } });
    await db.category.deleteMany({ where: { slug: testId } });
    await db.$disconnect();
  });

  it("posts an OPENING ledger entry and links an app user by phone (P2-D2)", async () => {
    const p = phone();
    const user = await db.user.create({ data: { email: `${testId}-u@example.com`, phone: `91${p}` } });
    const party = await createParty({ type: "CUSTOMER", name: `${testId} khata`, phone: p, openingBalance: 25_000 });
    expect(party.userId).toBe(user.id);
    expect(party.balance).toBe(25_000);
    const statement = await getStatement(party.id);
    expect(statement.rows).toHaveLength(1);
    expect(statement.rows[0]).toMatchObject({ type: "OPENING", debit: 25_000, credit: 0, balance: 25_000 });

    const payable = await createParty({ type: "SUPPLIER", name: `${testId} payable`, openingBalance: -9_000 });
    expect(payable.balance).toBe(-9_000);

    // editing the phone away unlinks; opening-balance edit posts an adjustment
    const edited = await updateParty(party.id, { phone: phone(), openingBalance: 20_000 });
    expect(edited.userId).toBeNull();
    expect(edited.balance).toBe(20_000);
  });

  it("payment-in hits the party ledger and the cash book; replays are idempotent", async () => {
    const party = await createParty({ type: "CUSTOMER", name: `${testId} payer`, phone: phone(), openingBalance: 50_000 });
    const clientRef = `${testId}-pay-${randomUUID()}`;
    const first = await recordPayment("IN", { partyId: party.id, amount: 30_000, method: "UPI", clientRef, note: testId });
    const again = await recordPayment("IN", { partyId: party.id, amount: 30_000, method: "UPI", clientRef, note: testId });
    expect(first.replayed).toBe(false);
    expect(again.replayed).toBe(true);
    expect((await db.party.findUniqueOrThrow({ where: { id: party.id } })).balance).toBe(20_000);

    const cash = await db.cashbookEntry.findMany({ where: { refId: clientRef } });
    expect(cash).toHaveLength(1);
    expect(cash[0]).toMatchObject({ account: "UPI", direction: "IN", type: "KHATA_COLLECTION", amount: 30_000 });
  });

  it("keeps the balance exact under 25 concurrent payments", async () => {
    const party = await createParty({ type: "CUSTOMER", name: `${testId} concurrent`, phone: phone(), openingBalance: 100_000 });
    await Promise.all(Array.from({ length: 25 }, (_, i) =>
      recordPayment("IN", { partyId: party.id, amount: 1_000 + i, method: "CASH", clientRef: `${testId}-c-${i}-${randomUUID()}`, note: testId })));
    const expected = 100_000 - Array.from({ length: 25 }, (_, i) => 1_000 + i).reduce((a, b) => a + b, 0);
    const stored = await db.party.findUniqueOrThrow({ where: { id: party.id } });
    expect(stored.balance).toBe(expected);
    const sum = await db.partyLedgerEntry.aggregate({ where: { partyId: party.id }, _sum: { debit: true, credit: true } });
    expect((sum._sum.debit ?? 0) - (sum._sum.credit ?? 0)).toBe(expected);
    const last = await db.partyLedgerEntry.findFirst({ where: { partyId: party.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    expect(last).not.toBeNull();
  });

  it("posts a purchase with free qty, avgCost, costPrice, ledger, cash and is idempotent; cancel reverses", async () => {
    const sup = await supplier();
    const item = await product({ stockMilli: 10_000, avgCost: 10_000, costPrice: 10_000 });
    const draft = await createDraft({
      supplierId: sup.id, billNo: `B-${testId}`, billDate: "2026-12-20",
      items: [{ productId: item.id, qtyMilli: 10_000, freeQtyMilli: 10_000, rate: 10_000, mrp: 15_000 }],
      payNow: 40_000, payAccount: "UPI", note: testId,
    });
    expect(draft.total).toBe(100_000);

    const results = await Promise.all([postPurchase(draft.id, { actorId: null }), postPurchase(draft.id, { actorId: null })]);
    expect(results.filter((r) => r.alreadyPosted)).toHaveLength(1);
    const posted = results.find((r) => !r.alreadyPosted)!.purchase;
    expect(posted.docNumber).toMatch(/^PU\/\d{2}-\d{2}\/\d{6}$/);

    const after = await db.product.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.stockMilli).toBe(30_000); // 10 old + 10 bought + 10 free
    expect(after.avgCost).toBe(6_667); // (10*100 + 10*100) / 30 units
    expect(after.costPrice).toBe(10_000);
    const moves = await db.stockMovement.findMany({ where: { referenceId: draft.id } });
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ type: "RESTOCK_PURCHASE", deltaMilli: 20_000, beforeMilli: 10_000, afterMilli: 30_000 });

    const supAfter = await db.party.findUniqueOrThrow({ where: { id: sup.id } });
    expect(supAfter.balance).toBe(-60_000); // owe 1000 - paid 400
    const cash = await db.cashbookEntry.findMany({ where: { refType: "PURCHASE", refId: draft.id } });
    expect(cash).toHaveLength(1);
    expect(cash[0]).toMatchObject({ account: "UPI", direction: "OUT", type: "PURCHASE_PAYMENT", amount: 40_000 });
    expect(await db.partyLedgerEntry.count({ where: { refId: draft.id } })).toBe(2);

    // cancel: stock still available -> reversal entries, party back to zero
    const cancelled = await cancelPurchase(draft.id);
    expect(cancelled.purchase.status).toBe("CANCELLED");
    expect((await cancelPurchase(draft.id)).alreadyCancelled).toBe(true);
    expect((await db.product.findUniqueOrThrow({ where: { id: item.id } })).stockMilli).toBe(10_000);
    expect((await db.party.findUniqueOrThrow({ where: { id: sup.id } })).balance).toBe(0);
    const net = await db.cashbookEntry.aggregate({ where: { refId: draft.id }, _sum: { amount: true } });
    expect(net._sum.amount).toBe(80_000); // 40k out + 40k back in
    await expect(postPurchase(draft.id)).rejects.toThrow(PurchaseError);
  });

  it("refuses to cancel when the stock has been sold", async () => {
    const sup = await supplier();
    const item = await product();
    const draft = await createDraft({ supplierId: sup.id, billNo: "X1", billDate: "2026-12-20", items: [{ productId: item.id, qtyMilli: 5_000, rate: 2_000 }] });
    await postPurchase(draft.id);
    await db.product.update({ where: { id: item.id }, data: { stockMilli: { decrement: 3_000 } } });
    await expect(cancelPurchase(draft.id)).rejects.toMatchObject({ status: 409 });
    // rolled back: still posted, stock and ledger untouched
    expect((await db.purchase.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("POSTED");
    expect((await db.product.findUniqueOrThrow({ where: { id: item.id } })).stockMilli).toBe(2_000);
    expect((await db.party.findUniqueOrThrow({ where: { id: sup.id } })).balance).toBe(-10_000);
  });

  it("sets avgCost to the rate when stock was negative, and tracks batches", async () => {
    const sup = await supplier();
    const item = await product({ stockMilli: -4_000, avgCost: 9_000, trackBatch: true });
    const draft = await createDraft({
      supplierId: sup.id, billNo: "N1", billDate: "2026-12-20", discount: 0, roundOff: 0,
      items: [{ productId: item.id, qtyMilli: 6_000, rate: 13_000, mrp: 20_000, batchNo: "L1", expiryDate: "2027-06-30" }],
    });
    await postPurchase(draft.id);
    const after = await db.product.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.avgCost).toBe(13_000);
    expect(after.stockMilli).toBe(2_000);
    const batch = await db.batch.findFirstOrThrow({ where: { productId: item.id } });
    expect(batch).toMatchObject({ batchNo: "L1", qtyMilli: 6_000, mrp: 20_000, costPrice: 13_000 });
    expect((await db.purchaseItem.findFirstOrThrow({ where: { purchaseId: draft.id } })).batchId).toBe(batch.id);
  });

  it("purchase return takes stock out, debits the supplier and books the refund", async () => {
    const sup = await supplier();
    const item = await product();
    const draft = await createDraft({ supplierId: sup.id, billNo: "R1", billDate: "2026-12-20", items: [{ productId: item.id, qtyMilli: 10_000, rate: 5_000 }] });
    const { purchase } = await postPurchase(draft.id);
    const ret = await postPurchaseReturn({
      purchaseId: purchase.id, items: [{ purchaseItemId: purchase.items[0].id, qtyMilli: 4_000 }], refund: 5_000, refundAccount: "CASH_DRAWER",
    });
    expect(ret.total).toBe(20_000);
    expect((await db.product.findUniqueOrThrow({ where: { id: item.id } })).stockMilli).toBe(6_000);
    // owed 500, debit note 200 => owe 300, refund 50 received => owe 350
    expect((await db.party.findUniqueOrThrow({ where: { id: sup.id } })).balance).toBe(-35_000);
    const cash = await db.cashbookEntry.findMany({ where: { refType: "PURCHASE_RETURN", refId: ret.id } });
    expect(cash[0]).toMatchObject({ direction: "IN", amount: 5_000, type: "SUPPLIER_PAYMENT" });
    await expect(postPurchaseReturn({ purchaseId: purchase.id, items: [{ purchaseItemId: purchase.items[0].id, qtyMilli: 7_000 }] }))
      .rejects.toThrow(/exceeds/);
    await expect(cancelPurchase(purchase.id)).rejects.toMatchObject({ status: 409 });
  });

  it("opening stock sets stock, avgCost and an OPENING movement, once", async () => {
    const item = await product({ stockMilli: 3_000 });
    await postOpeningStock([{ productId: item.id, qtyMilli: 40_000, cost: 7_500 }]);
    const after = await db.product.findUniqueOrThrow({ where: { id: item.id } });
    expect(after).toMatchObject({ stockMilli: 40_000, avgCost: 7_500, costPrice: 7_500, openingStockMilli: 40_000 });
    const move = await db.stockMovement.findFirstOrThrow({ where: { productId: item.id, type: "OPENING" } });
    expect(move).toMatchObject({ deltaMilli: 37_000, beforeMilli: 3_000, afterMilli: 40_000 });
    await expect(postOpeningStock([{ productId: item.id, qtyMilli: 1, cost: 1 }])).rejects.toMatchObject({ status: 409 });
  });
});
