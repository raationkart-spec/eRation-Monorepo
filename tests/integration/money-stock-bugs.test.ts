import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { Role } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { POST as createOnlineOrder } from "@/app/api/orders/route";
import { PATCH as updateAdminOrderStatus } from "@/app/api/admin/orders/[id]/status/route";
import { POST as createPosSale } from "@/app/api/admin/pos/sales/route";
import { POST as createPosReturn } from "@/app/api/admin/pos/returns/route";
import {
  cancelPurchase,
  createDraft,
  postPurchase,
  postPurchaseReturn,
} from "@/lib/purchasing/service";
import { itemSales } from "@/lib/reports/definitions/item-sales";
import { salesSummary } from "@/lib/reports/definitions/sales-summary";
import { categorySales } from "@/lib/reports/definitions/category-sales";
import { hourlyHeatmap } from "@/lib/reports/definitions/hourly-heatmap";
import { monthlyPnl } from "@/lib/reports/definitions/monthly-pnl";
import { dayBook } from "@/lib/reports/definitions/day-book";
import { buildShiftReport } from "@/lib/pos/shifts";
import { parseReportParams } from "@/lib/reports/run";

const { state } = vi.hoisted(() => ({
  state: {
    authUser: null as null | { id: string; name: string; role: Role; permissions?: string[] },
  },
}));

vi.mock("@/lib/auth", () => ({
  auth: async () => (state.authUser ? { user: { id: state.authUser.id } } : null),
}));

vi.mock("@/lib/authGuard", async () => {
  const { NextResponse } = await import("next/server");
  return {
    assertAuthorizedRoles: async (allowedRoles: Role[] = ["ADMIN", "MANAGER", "CASHIER"]) => {
      if (!state.authUser) {
        return {
          authorized: false,
          response: NextResponse.json({ error: "Authentication required" }, { status: 401 }),
        };
      }
      if (!allowedRoles.includes(state.authUser.role)) {
        return {
          authorized: false,
          response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
        };
      }
      return { authorized: true, user: state.authUser };
    },
  };
});

vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return { db: new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL }) };
});

const url = process.env.TEST_DATABASE_URL;
const localDb = url ? new URL(url) : null;
const safe =
  Boolean(localDb) &&
  ["localhost", "127.0.0.1", "::1", "[::1]"].includes(localDb!.hostname) &&
  !/prod/i.test(localDb!.pathname) &&
  localDb!.pathname !== "/postgres" &&
  localDb!.pathname !== "/";

const tag = `rev_${randomUUID().slice(0, 8)}`;

function jsonReq(path: string, method: string, body: object, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

(safe ? describe : describe.skip)("Review: Money and Stock Bugs", () => {
  const catSlug = `${tag}-cat`;
  const adminId = `${tag}-admin`;
  const customerId = `${tag}-cust`;
  const riderId = `${tag}-rider`;
  const prodId = `${tag}-prod`;
  const prodId2 = `${tag}-prod-2`;
  const termId = `${tag}-term`;
  const shiftId = `${tag}-shift`;
  const supplierId = `${tag}-supp`;

  beforeAll(async () => {
    await db.storeConfig.upsert({
      where: { id: "default" },
      create: {
        id: "default",
        storeName: "Review Store",
        isStoreOpen: true,
        minOrderValue: 0,
        deliveryFee: 0,
        freeDeliveryThreshold: 0,
        platformFee: 0,
        posMaxDiscountPercent: 50,
      },
      update: { isStoreOpen: true, minOrderValue: 0, deliveryFee: 0, freeDeliveryThreshold: 0, platformFee: 0 },
    });

    await db.serviceablePincode.upsert({
      where: { pincode: "734001" },
      create: { pincode: "734001" },
      update: {},
    });

    await db.category.create({
      data: { slug: catSlug, name: "Review Cat", emoji: "🛒" },
    });

    await db.user.createMany({
      data: [
        { id: adminId, name: "Review Admin", email: `${adminId}@test.local`, role: "ADMIN", isActive: true },
        {
          id: customerId,
          name: "Review Customer",
          email: `${customerId}@test.local`,
          role: "CUSTOMER",
          isActive: true,
          tokenBalance: 100, // Worth ₹25 (2500 paise)
        },
        { id: riderId, name: "Review Rider", email: `${riderId}@test.local`, role: "RIDER", isActive: true },
      ],
    });

    await db.product.createMany({
      data: [
        {
          id: prodId,
          slug: prodId,
          name: "Review Rice 1kg",
          emoji: "🍚",
          unit: "1 kg",
          uom: "KG",
          price: 10000, // ₹100.00
          mrp: 12000, // ₹120.00
          costPrice: 6000, // ₹60.00
          avgCost: 6000,
          stockMilli: 100_000, // 100 kg
          openingStockMilli: 100_000,
          categorySlug: catSlug,
          storeId: "main",
          isActive: true,
        },
        {
          id: prodId2,
          slug: prodId2,
          name: "Review Dal 1kg",
          emoji: "🫘",
          unit: "1 kg",
          uom: "KG",
          price: 10000,
          mrp: 12000,
          costPrice: 6000,
          avgCost: 6000,
          stockMilli: 100_000,
          openingStockMilli: 100_000,
          categorySlug: catSlug,
          storeId: "main",
          isActive: true,
        },
      ],
    });

    await db.terminal.create({
      data: {
        id: termId,
        name: "Review Counter",
        storeId: "main",
        deviceFingerprint: `${tag}-fp`,
      },
    });

    await db.shift.create({
      data: {
        id: shiftId,
        terminalId: termId,
        cashierId: adminId,
        storeId: "main",
        openingFloat: 50000,
        expectedCash: 50000,
        status: "OPEN",
      },
    });

    await db.party.create({
      data: {
        id: supplierId,
        type: "SUPPLIER",
        name: "Review Supplier",
        phone: "9876543210",
      },
    });
  });

  afterAll(async () => {
    await db.deliveryAssignment.deleteMany({ where: { order: { items: { some: { productId: prodId } } } } });
    await db.cashbookEntry.deleteMany({ where: { actorId: { in: [adminId, customerId, riderId] } } });
    await db.partyLedgerEntry.deleteMany({ where: { partyId: supplierId } });
    await db.payment.deleteMany({ where: { order: { items: { some: { productId: prodId } } } } });
    await db.orderStatusHistory.deleteMany({ where: { order: { items: { some: { productId: prodId } } } } });
    await db.orderItem.deleteMany({ where: { productId: { in: [prodId, prodId2] } } });
    await db.order.deleteMany({ where: { OR: [{ userId: customerId }, { cashierId: adminId }, { shiftId }] } });
    await db.purchaseReturnItem.deleteMany({ where: { purchaseItem: { productId: prodId } } });
    await db.purchaseReturn.deleteMany({ where: { purchase: { supplierId } } });
    await db.purchaseItem.deleteMany({ where: { productId: prodId } });
    await db.purchase.deleteMany({ where: { supplierId } });
    await db.stockMovement.deleteMany({ where: { productId: { in: [prodId, prodId2] } } });
    await db.idempotencyKey.deleteMany({ where: { key: { contains: tag } } });
    await db.shift.deleteMany({ where: { id: shiftId } });
    await db.terminal.deleteMany({ where: { id: termId } });
    await db.party.deleteMany({ where: { id: supplierId } });
    await db.product.deleteMany({ where: { id: { in: [prodId, prodId2] } } });
    await db.user.deleteMany({ where: { id: { in: [adminId, customerId, riderId] } } });
    await db.category.deleteMany({ where: { slug: catSlug } });
    await db.$disconnect();
  });

  it("BUG 1: Concurrent online orders double-spend loyalty tokens without row lock", async () => {
    // Customer has exactly 100 tokens (₹25 discount).
    await db.user.update({ where: { id: customerId }, data: { tokenBalance: 100 } });
    state.authUser = { id: customerId, name: "Review Customer", role: "CUSTOMER" };

    const makeOrderReq = (idemKey: string, pId: string) =>
      jsonReq(
        "/api/orders",
        "POST",
        {
          items: [{ productId: pId, qtyMilli: 1000 }], // ₹100 item -> earns 10 tokens
          customerName: "Review Customer",
          customerPhone: "9876543210",
          address: {
            line1: "123 Main St",
            city: "Siliguri",
            state: "WB",
            pincode: "734001",
          },
          paymentMethod: "COD",
          tokensToRedeem: 100,
        },
        { "Idempotency-Key": idemKey },
      );

    const [res1, res2] = await Promise.all([
      createOnlineOrder(makeOrderReq(`${tag}-tok-1`, prodId)),
      createOnlineOrder(makeOrderReq(`${tag}-tok-2`, prodId2)),
    ]);

    expect(res1.status).toBe(201);
    expect(res2.status).toBe(201);

    const body1 = await res1.json();
    const body2 = await res2.json();

    // Only ONE order should have been able to redeem the 100 tokens (₹25 discount).
    const totalTokenDiscount = body1.order.tokenDiscount + body2.order.tokenDiscount;
    expect(totalTokenDiscount).toBe(2500);

    const userAfter = await db.user.findUniqueOrThrow({ where: { id: customerId } });
    expect(userAfter.tokenBalance).toBeGreaterThanOrEqual(0);
  });

  it("BUG 2: postPurchaseReturn allows >100% return when purchaseItemId is repeated in items[]", async () => {
    const draft = await createDraft({
      supplierId,
      billNo: `${tag}-B1`,
      billDate: "2026-12-20",
      items: [{ productId: prodId, qtyMilli: 2000, rate: 5000 }], // 2 units @ ₹50 = ₹100
    });
    const { purchase } = await postPurchase(draft.id, { actorId: adminId });
    const itemId = purchase.items[0].id;

    // Attempting to return 2000 + 2000 = 4000 milli-units (200% of purchased qty)
    await expect(
      postPurchaseReturn(
        {
          purchaseId: purchase.id,
          items: [
            { purchaseItemId: itemId, qtyMilli: 2000 },
            { purchaseItemId: itemId, qtyMilli: 2000 },
          ],
        },
        adminId,
      ),
    ).rejects.toThrow(/exceeds/i);
  });

  it("BUG 3: Concurrent cancelPurchase and postPurchaseReturn both succeed and double-debit supplier", async () => {
    const draft = await createDraft({
      supplierId,
      billNo: `${tag}-B2`,
      billDate: "2026-12-20",
      items: [{ productId: prodId, qtyMilli: 2000, rate: 5000 }], // ₹100
    });
    const { purchase } = await postPurchase(draft.id, { actorId: adminId });
    const itemId = purchase.items[0].id;

    const beforeParty = await db.party.findUniqueOrThrow({ where: { id: supplierId } });

    const [cancelRes, returnRes] = await Promise.allSettled([
      cancelPurchase(purchase.id, adminId),
      postPurchaseReturn(
        {
          purchaseId: purchase.id,
          items: [{ purchaseItemId: itemId, qtyMilli: 2000 }],
        },
        adminId,
      ),
    ]);

    // At most ONE of cancel or return should succeed!
    const successes = [cancelRes, returnRes].filter((r) => r.status === "fulfilled");
    expect(successes.length).toBe(1);

    const afterParty = await db.party.findUniqueOrThrow({ where: { id: supplierId } });
    // Net change from beforeParty (which already includes the ₹100 purchase credit) should be +₹100 debit, not +₹200.
    expect(afterParty.balance - beforeParty.balance).toBe(10000);
  });

  it("BUG 4: item-sales, sales-summary, category-sales, hourly-heatmap add SALE_RETURN as positive sales", async () => {
    state.authUser = { id: adminId, name: "Review Admin", role: "ADMIN" };
    const saleStart = new Date();

    // 1. Create a POS sale of 1 unit @ ₹100
    const saleRes = await createPosSale(
      jsonReq("/api/admin/pos/sales", "POST", {
        terminalId: termId,
        shiftId,
        lines: [{ productId: prodId, qtyMilli: 1000 }],
        payments: [{ method: "CASH", amount: 10000, tenderedAmount: 10000 }],
      }, { "Idempotency-Key": `${tag}-pos-sale-1` }),
    );
    expect(saleRes.status).toBe(201);
    const saleBody = await saleRes.json();

    // 2. Return the entire 1 unit @ ₹100
    const retRes = await createPosReturn(
      jsonReq("/api/admin/pos/returns", "POST", {
        terminalId: termId,
        shiftId,
        orderId: saleBody.orderId,
        refundMethod: "CASH",
        reason: "Customer changed mind",
        lines: [{ orderItemId: saleBody.items[0].id, qtyMilli: 1000, damaged: false }],
      }),
    );
    expect(retRes.status).toBe(201);

    const todayIst = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(saleStart);
    const params = parseReportParams(itemSales, { from: todayIst, to: todayIst, channel: "POS" });

    const [itemRows, summaryRows, catRows, heatRows] = await Promise.all([
      itemSales.run(db, params),
      salesSummary.run(db, params),
      categorySales.run(db, params),
      hourlyHeatmap.run(db, params),
    ]);

    const item = itemRows.find((r: any) => r.item === "Review Rice 1kg");
    // Net qty and net revenue after full return should be 0, not 2 and ₹200!
    expect(item?.qty ?? 0).toBe(0);
    expect(item?.revenue ?? 0).toBe(0);
    expect(summaryRows[0]?.net ?? 0).toBe(0);
    expect(catRows.find((r: any) => r.category === "Review Cat")?.revenue ?? 0).toBe(0);
    const heatTotal = heatRows.reduce((s: number, r: any) => s + Number(r.sales), 0);
    expect(heatTotal).toBe(0);
  });

  it("BUG 5: monthly-pnl double-subtracts billDiscount from netSales", async () => {
    state.authUser = { id: adminId, name: "Review Admin", role: "ADMIN" };
    const saleStart = new Date();

    // POS sale: 1 unit @ ₹100 with ₹20 billDiscount -> net payable = ₹80 (8000 paise)
    const saleRes = await createPosSale(
      jsonReq("/api/admin/pos/sales", "POST", {
        terminalId: termId,
        shiftId,
        lines: [{ productId: prodId, qtyMilli: 1000 }],
        billDiscount: { type: "FLAT", amount: 2000 },
        payments: [{ method: "CASH", amount: 8000, tenderedAmount: 8000 }],
      }, { "Idempotency-Key": `${tag}-pos-sale-disc` }),
    );
    expect(saleRes.status).toBe(201);

    const todayIst = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(saleStart);
    const monthStr = todayIst.slice(0, 7);
    const params = parseReportParams(monthlyPnl, { from: todayIst, to: todayIst });

    const pnlRows = await monthlyPnl.run(db, params);
    const row = pnlRows.find((r: any) => r.month === monthStr);

    // Total net sales across all orders in this test should include +8000 for this bill, not +6000.
    // Query expected net sales directly: SUM(subtotal - discount - tokenDiscount) signed by type
    const [expected] = await db.$queryRaw<{ net: number }[]>`
      SELECT COALESCE(SUM(
        CASE WHEN type = 'SALE' THEN (subtotal - discount - "tokenDiscount")
             ELSE -(subtotal - discount - "tokenDiscount") END
      ), 0)::float8 AS net
      FROM "Order"
      WHERE status <> 'CANCELLED'
        AND "createdAt" >= ${params.start}
        AND "createdAt" < ${params.endExclusive}
    `;
    expect(row?.netSales).toBe(expected.net);
  });

  it("BUG 6: Admin marking COD order DELIVERED via status route omits CashbookEntry and DeliveryAssignment tally", async () => {
    state.authUser = { id: customerId, name: "Review Customer", role: "CUSTOMER" };
    const orderRes = await createOnlineOrder(
      jsonReq("/api/orders", "POST", {
        items: [{ productId: prodId, qtyMilli: 1000 }], // ₹100 COD
        customerName: "Review Customer",
        customerPhone: "9876543210",
        address: {
          line1: "123 Main St",
          city: "Siliguri",
          state: "WB",
          pincode: "734001",
        },
        paymentMethod: "COD",
      }, { "Idempotency-Key": `${tag}-cod-1` }),
    );
    expect(orderRes.status).toBe(201);
    const { order } = await orderRes.json();

    // Advance order PLACED -> CONFIRMED -> PACKED -> OUT_FOR_DELIVERY -> DELIVERED as ADMIN
    state.authUser = { id: adminId, name: "Review Admin", role: "ADMIN" };
    for (const nextStatus of ["CONFIRMED", "PACKED", "OUT_FOR_DELIVERY"]) {
      const r = await updateAdminOrderStatus(
        jsonReq(`/api/admin/orders/${order.id}/status`, "PATCH", { status: nextStatus }),
        { params: Promise.resolve({ id: order.id }) },
      );
      expect(r.status).toBe(200);
    }

    await db.deliveryAssignment.create({
      data: { orderId: order.id, riderId },
    });

    const deliverRes = await updateAdminOrderStatus(
      jsonReq(`/api/admin/orders/${order.id}/status`, "PATCH", { status: "DELIVERED" }),
      { params: Promise.resolve({ id: order.id }) },
    );
    expect(deliverRes.status).toBe(200);

    // Either CashbookEntry recorded the ₹100, OR DeliveryAssignment recorded codCollected = 10000 for rider tally.
    const cashEntries = await db.cashbookEntry.findMany({
      where: { refId: order.id },
    });
    const assignment = await db.deliveryAssignment.findUniqueOrThrow({ where: { orderId: order.id } });
    expect(cashEntries.length > 0 || assignment.codCollected === 10000).toBe(true);
  });

  it("BUG 7: Guest online Idempotency-Key is global and leaks order + accessToken to another caller", async () => {
    state.authUser = null; // Guest
    const payload = {
      items: [{ productId: prodId, qtyMilli: 1000 }],
      customerName: "Guest One",
      customerPhone: "9876543210",
      address: {
        line1: "123 Main St",
        city: "Siliguri",
        state: "WB",
        pincode: "734001",
      },
      paymentMethod: "COD",
    };
    const sharedKey = `${tag}-guest-shared-key`;

    const res1 = await createOnlineOrder(
      jsonReq("/api/orders", "POST", payload, { "Idempotency-Key": sharedKey }),
    );
    expect(res1.status).toBe(201);
    const body1 = await res1.json();
    expect(body1.order.accessToken).toBeTruthy();

    // Another user (authenticated customerId) uses the same key with the same payload
    state.authUser = { id: customerId, name: "Review Customer", role: "CUSTOMER" };
    const res2 = await createOnlineOrder(
      jsonReq("/api/orders", "POST", payload, { "Idempotency-Key": sharedKey }),
    );
    // Should NOT replay Guest One's order (and accessToken) to customerId!
    const body2 = await res2.json();
    expect(body2.order?.id).not.toBe(body1.order.id);
    expect(body2.order?.accessToken).toBeNull();
  });

  it("BUG 6b: Admin marking counter-pickup COD order DELIVERED posts CashbookEntry to open shift", async () => {
    state.authUser = { id: customerId, name: "Review Customer", role: "CUSTOMER" };
    const orderRes = await createOnlineOrder(
      jsonReq("/api/orders", "POST", {
        items: [{ productId: prodId, qtyMilli: 1000 }], // ₹100 COD
        customerName: "Review Customer",
        customerPhone: "9876543210",
        address: {
          line1: "123 Main St",
          city: "Siliguri",
          state: "WB",
          pincode: "734001",
        },
        paymentMethod: "COD",
      }, { "Idempotency-Key": `${tag}-cod-pickup` }),
    );
    expect(orderRes.status).toBe(201);
    const { order } = await orderRes.json();

    state.authUser = { id: adminId, name: "Review Admin", role: "ADMIN" };
    for (const nextStatus of ["CONFIRMED", "PACKED", "OUT_FOR_DELIVERY", "DELIVERED"]) {
      const r = await updateAdminOrderStatus(
        jsonReq(`/api/admin/orders/${order.id}/status`, "PATCH", { status: nextStatus }),
        { params: Promise.resolve({ id: order.id }) },
      );
      expect(r.status).toBe(200);
    }

    const cashEntries = await db.cashbookEntry.findMany({ where: { refId: order.id } });
    expect(cashEntries.length).toBe(1);
    expect(cashEntries[0].account).toBe("CASH_DRAWER");
    expect(cashEntries[0].direction).toBe("IN");
    expect(cashEntries[0].amount).toBe(10000);
    expect(cashEntries[0].shiftId).toBe(shiftId);
  });

  it("PLAUSIBLE 1: day-book and monthly-pnl net reversed PETTY_PAYOUT (direction IN) instead of treating it as outflow", async () => {
    const now = new Date();
    const todayIst = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
    const monthStr = todayIst.slice(0, 7);
    const pnlParams = parseReportParams(monthlyPnl, { from: todayIst, to: todayIst });
    const beforePnl = (await monthlyPnl.run(db, pnlParams)).find((r: any) => r.month === monthStr)?.expenses ?? 0;

    const orig = await db.cashbookEntry.create({
      data: {
        storeId: "main",
        account: "CASH_DRAWER",
        direction: "OUT",
        type: "PETTY_PAYOUT",
        amount: 4500,
        category: "tea",
        note: `${tag}-petty`,
        actorId: adminId,
      },
    });
    await db.cashbookEntry.create({
      data: {
        storeId: "main",
        account: "CASH_DRAWER",
        direction: "IN",
        type: "PETTY_PAYOUT",
        amount: 4500,
        category: "tea",
        note: `${tag}-petty-reversal`,
        reversalOfId: orig.id,
        actorId: adminId,
      },
    });

    const afterPnl = (await monthlyPnl.run(db, pnlParams)).find((r: any) => r.month === monthStr)?.expenses ?? 0;
    expect(afterPnl).toBe(beforePnl);

    const dbParams = parseReportParams(dayBook, { from: todayIst, to: todayIst, voucherType: "PETTY_PAYOUT" });
    const dbRows = await dayBook.run(db, dbParams);
    const revRow = dbRows.find((r: any) => r.note === `${tag}-petty-reversal`);
    expect(revRow).toBeDefined();
    expect(revRow!.inAmount).toBe(4500);
    expect(revRow!.outAmount).toBe(0);
  });

  it("PLAUSIBLE 2: item-sales uses net-after-discounts instead of gross subtotal for revenue and margin", async () => {
    state.authUser = { id: adminId, name: "Review Admin", role: "ADMIN" };
    const saleStart = new Date();
    const res = await createPosSale(
      jsonReq("/api/admin/pos/sales", "POST", {
        terminalId: termId,
        shiftId,
        lines: [{ productId: prodId2, qtyMilli: 1000 }], // ₹100 item, cost ₹60
        billDiscount: { type: "FLAT", amount: 2000 }, // ₹20 discount -> net ₹80
        payments: [{ method: "CASH", amount: 8000, tenderedAmount: 8000 }],
      }, { "Idempotency-Key": `${tag}-pos-item-net` }),
    );
    expect(res.status).toBe(201);

    const todayIst = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(saleStart);
    const params = parseReportParams(itemSales, { from: todayIst, to: todayIst, channel: "POS" });
    const rows = await itemSales.run(db, params);
    const dal = rows.find((r: any) => r.item === "Review Dal 1kg");
    // Revenue should be net ₹80 (8000), not gross ₹100 (10000); profit = 8000 - 6000 = 2000
    expect(dal?.revenue).toBe(8000);
    expect(dal?.profit).toBe(2000);
    expect(dal?.margin).toBeCloseTo(25, 2);
  });

  it("PLAUSIBLE 3: X/Z shift report itemizes CASH_IN, BANK_DEPOSIT, OWNER_WITHDRAWAL and EXPENSE", async () => {
    const shift = await db.shift.findUniqueOrThrow({ where: { id: shiftId } });
    await db.cashbookEntry.createMany({
      data: [
        { storeId: "main", shiftId, terminalId: termId, account: "CASH_DRAWER", direction: "IN", type: "CASH_IN", amount: 10000, actorId: adminId },
        { storeId: "main", shiftId, terminalId: termId, account: "CASH_DRAWER", direction: "OUT", type: "BANK_DEPOSIT", amount: 5000, actorId: adminId },
        { storeId: "main", shiftId, terminalId: termId, account: "BANK", direction: "IN", type: "BANK_DEPOSIT", amount: 5000, actorId: adminId },
        { storeId: "main", shiftId, terminalId: termId, account: "CASH_DRAWER", direction: "OUT", type: "OWNER_WITHDRAWAL", amount: 3000, actorId: adminId },
        { storeId: "main", shiftId, terminalId: termId, account: "CASH_DRAWER", direction: "OUT", type: "EXPENSE", amount: 2000, actorId: adminId },
      ],
    });

    const report = await db.$transaction((tx) => buildShiftReport(tx as any, shift, "X"));
    expect(report.cashIn).toBe(10000);
    expect(report.bankDeposits).toBe(5000);
    expect(report.ownerWithdrawals).toBe(3000);
    expect(report.expenses).toBe(2000);
  });
});
