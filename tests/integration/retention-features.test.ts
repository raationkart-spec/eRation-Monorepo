import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { GET as getLists, POST as createList } from "@/app/api/user/lists/route";
import {
  GET as getListById,
  PATCH as patchListById,
  DELETE as deleteListById,
} from "@/app/api/user/lists/[id]/route";
import { POST as upsertListItem } from "@/app/api/user/lists/[id]/items/route";
import { POST as addListToCart } from "@/app/api/user/lists/[id]/to-cart/route";
import { POST as createOrder } from "@/app/api/orders/route";
import { POST as cancelOrder } from "@/app/api/orders/[id]/cancel/route";
import { GET as getDeliverySlots } from "@/app/api/delivery-slots/route";
import { createSale } from "@/lib/pos/saleService";
import { getIstDateStrings, parseSlotDate } from "@/lib/deliverySlots";

const testId = vi.hoisted(() => `p57-${crypto.randomUUID().slice(0, 8)}`);
const requesterMock = vi.hoisted(() => ({
  current: null as null | { id: string; role: string; isStaff: boolean },
}));

vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return { db: new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL }) };
});

vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

vi.mock("@/lib/orders/access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/orders/access")>();
  return {
    ...actual,
    resolveRequester: async () => requesterMock.current,
  };
});

vi.mock("@/lib/rateLimit", () => ({
  getClientIp: () => "127.0.0.1",
  rateLimitAsync: async () => true,
}));

const url = process.env.TEST_DATABASE_URL;
const safe = !!url && !/prod/i.test(url) && /localhost|127\.0\.0\.1|test/i.test(url);

describe.skipIf(!safe)("P5-7 Retention Features on PostgreSQL", () => {
  let userAId = "";
  let userBId = "";
  let cashierId = "";
  let terminalId = "";
  let shiftId = "";
  let partyWithUserId = "";
  let prodInStockId = "";
  let prodOutOfStockId = "";
  let prodInactiveId = "";
  let prodPosId = "";
  let slotId = "";
  let orderAId = "";
  const createdOrderIds: string[] = [];

  beforeAll(async () => {
    await db.category.upsert({
      where: { slug: testId },
      update: {},
      create: { name: testId, slug: testId, emoji: "🧪" },
    });

    await db.serviceablePincode.upsert({
      where: { pincode: "734001" },
      update: {},
      create: { pincode: "734001" },
    });

    await db.storeConfig.upsert({
      where: { id: "default" },
      update: { isStoreOpen: true, minOrderValue: 0 },
      create: { id: "default", isStoreOpen: true, minOrderValue: 0 },
    });

    const [userA, userB, cashier] = await Promise.all([
      db.user.create({
        data: { name: "User A", email: `${testId}-a@test.local`, role: "CUSTOMER" },
      }),
      db.user.create({
        data: { name: "User B", email: `${testId}-b@test.local`, role: "CUSTOMER" },
      }),
      db.user.create({
        data: {
          name: "Cashier P57",
          email: `${testId}-cashier@test.local`,
          role: "CASHIER",
          permissions: ["pos.sale"],
        },
      }),
    ]);
    userAId = userA.id;
    userBId = userB.id;
    cashierId = cashier.id;

    const party = await db.party.create({
      data: {
        type: "CUSTOMER",
        name: "Linked Loyalty Customer",
        phone: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`,
        userId: userAId,
      },
    });
    partyWithUserId = party.id;

    const terminal = await db.terminal.create({
      data: {
        name: `${testId}-term`,
        storeId: "default",
        deviceFingerprint: `${testId}-fp`,
      },
    });
    terminalId = terminal.id;

    const shift = await db.shift.create({
      data: {
        terminalId,
        cashierId,
        storeId: "default",
        openingFloat: 10000,
        expectedCash: 10000,
        status: "OPEN",
      },
    });
    shiftId = shift.id;

    const [p1, p2, p3, p4] = await Promise.all([
      db.product.create({
        data: {
          name: `${testId} InStock`,
          slug: `${testId}-instock-${randomUUID().slice(0, 6)}`,
          categorySlug: testId,
          unit: "1 kg",
          mrp: 5000,
          price: 4500,
          emoji: "🍚",
          tags: [],
          stockMilli: 50_000,
          openingStockMilli: 50_000,
          isActive: true,
        },
      }),
      db.product.create({
        data: {
          name: `${testId} OutOfStock`,
          slug: `${testId}-oos-${randomUUID().slice(0, 6)}`,
          categorySlug: testId,
          unit: "1 L",
          mrp: 15000,
          price: 14000,
          emoji: "🛢️",
          tags: [],
          stockMilli: 0,
          openingStockMilli: 0,
          isActive: true,
        },
      }),
      db.product.create({
        data: {
          name: `${testId} Inactive`,
          slug: `${testId}-inactive-${randomUUID().slice(0, 6)}`,
          categorySlug: testId,
          unit: "500 g",
          mrp: 3000,
          price: 2500,
          emoji: "🧂",
          tags: [],
          stockMilli: 10_000,
          openingStockMilli: 10_000,
          isActive: false,
        },
      }),
      db.product.create({
        data: {
          name: `${testId} POS Item`,
          slug: `${testId}-pos-${randomUUID().slice(0, 6)}`,
          categorySlug: testId,
          unit: "1 pc",
          mrp: 10000,
          price: 10000,
          emoji: "📦",
          tags: [],
          stockMilli: 50_000,
          openingStockMilli: 50_000,
          isActive: true,
          storeId: "default",
        },
      }),
    ]);
    prodInStockId = p1.id;
    prodOutOfStockId = p2.id;
    prodInactiveId = p3.id;
    prodPosId = p4.id;

    const orderA = await db.order.create({
      data: {
        orderNumber: `${testId}-ORD-A`,
        userId: userAId,
        customerName: "User A",
        customerPhone: "9876543210",
        addressLine: "1 Test Road, Siliguri - 734001",
        subtotal: 4500,
        deliveryFee: 0,
        total: 4500,
        items: {
          create: [
            {
              productId: prodInStockId,
              name: p1.name,
              unit: p1.unit,
              emoji: p1.emoji,
              price: p1.price,
              mrp: p1.mrp,
              quantity: 1,
              qtyMilli: 1000,
              subtotal: 4500,
            },
          ],
        },
      },
    });
    orderAId = orderA.id;
    createdOrderIds.push(orderAId);

    const todayStr = getIstDateStrings(1)[0];
    const slot = await db.deliverySlot.create({
      data: {
        date: parseSlotDate(todayStr),
        startTime: "15:00",
        endTime: "17:00",
        capacity: 5,
        bookedCount: 0,
        isActive: true,
      },
    });
    slotId = slot.id;
  });

  afterAll(async () => {
    try {
      await db.shoppingList.deleteMany({ where: { userId: { in: [userAId, userBId] } } });
      if (createdOrderIds.length > 0) {
        await db.stockMovement.deleteMany({ where: { referenceId: { in: createdOrderIds } } });
        await db.cashbookEntry.deleteMany({ where: { refId: { in: createdOrderIds } } });
        await db.payment.deleteMany({ where: { orderId: { in: createdOrderIds } } });
        await db.order.deleteMany({ where: { id: { in: createdOrderIds } } });
      }
      await db.deliverySlot.deleteMany({ where: { id: slotId } });
      await db.shift.deleteMany({ where: { id: shiftId } });
      await db.terminal.deleteMany({ where: { id: terminalId } });
      await db.party.deleteMany({ where: { id: partyWithUserId } });
      await db.product.deleteMany({
        where: { id: { in: [prodInStockId, prodOutOfStockId, prodInactiveId, prodPosId] } },
      });
      await db.user.deleteMany({ where: { id: { in: [userAId, userBId, cashierId] } } });
      await db.category.deleteMany({ where: { slug: testId } });
    } finally {
      await db.$disconnect();
    }
  });

  it("enforces owner-only access on saved lists (no IDOR) and checks live stock when adding to cart", async () => {
    // 1. User A creates a list from past order
    requesterMock.current = { id: userAId, role: "CUSTOMER", isStaff: false };
    const createRes = await createList(
      new NextRequest("http://localhost/api/user/lists", {
        method: "POST",
        body: JSON.stringify({ orderId: orderAId, name: "Monthly Kirana" }),
      })
    );
    expect(createRes.status).toBe(201);
    const { list } = await createRes.json();
    expect(list.name).toBe("Monthly Kirana");
    expect(list.items).toHaveLength(1);

    // Add an out-of-stock item and an inactive item directly in DB to simulate stock changing later
    await db.shoppingListItem.createMany({
      data: [
        { listId: list.id, productId: prodOutOfStockId, qtyMilli: 1000 },
        { listId: list.id, productId: prodInactiveId, qtyMilli: 1000 },
      ],
    });

    // 2. User B tries to read/modify/delete/to-cart User A's list -> 404
    requesterMock.current = { id: userBId, role: "CUSTOMER", isStaff: false };
    const getB = await getListById(new NextRequest(`http://localhost/api/user/lists/${list.id}`), {
      params: Promise.resolve({ id: list.id }),
    });
    expect(getB.status).toBe(404);

    const patchB = await patchListById(
      new NextRequest(`http://localhost/api/user/lists/${list.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: "Hacked" }),
      }),
      { params: Promise.resolve({ id: list.id }) }
    );
    expect(patchB.status).toBe(404);

    const itemB = await upsertListItem(
      new NextRequest(`http://localhost/api/user/lists/${list.id}/items`, {
        method: "POST",
        body: JSON.stringify({ productId: prodInStockId, qtyMilli: 2000 }),
      }),
      { params: Promise.resolve({ id: list.id }) }
    );
    expect(itemB.status).toBe(404);

    const toCartB = await addListToCart(
      new NextRequest(`http://localhost/api/user/lists/${list.id}/to-cart`, { method: "POST" }),
      { params: Promise.resolve({ id: list.id }) }
    );
    expect(toCartB.status).toBe(404);

    const delB = await deleteListById(
      new NextRequest(`http://localhost/api/user/lists/${list.id}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: list.id }) }
    );
    expect(delB.status).toBe(404);

    const fromOrderB = await createList(
      new NextRequest("http://localhost/api/user/lists", {
        method: "POST",
        body: JSON.stringify({ orderId: orderAId }),
      })
    );
    expect(fromOrderB.status).toBe(404);

    // 3. User A adds whole list to cart -> 1 added, 2 skipped (out-of-stock + inactive)
    requesterMock.current = { id: userAId, role: "CUSTOMER", isStaff: false };
    const listAllRes = await getLists(new NextRequest("http://localhost/api/user/lists"));
    expect(listAllRes.status).toBe(200);

    const toCartA = await addListToCart(
      new NextRequest(`http://localhost/api/user/lists/${list.id}/to-cart`, { method: "POST" }),
      { params: Promise.resolve({ id: list.id }) }
    );
    expect(toCartA.status).toBe(200);
    const toCartData = await toCartA.json();
    expect(toCartData.added).toHaveLength(1);
    expect(toCartData.added[0].product.id).toBe(prodInStockId);
    expect(toCartData.skipped).toHaveLength(2);
    expect(toCartData.skipped.map((s: any) => s.reason).sort()).toEqual([
      "INACTIVE",
      "OUT_OF_STOCK",
    ]);
  });

  it("enforces slot capacity under 20 concurrent bookings and releases slot on cancel", async () => {
    // Verify slot is returned by GET /api/delivery-slots
    const slotsRes = await getDeliverySlots();
    expect(slotsRes.status).toBe(200);
    const slotsData = await slotsRes.json();
    expect(slotsData.slots.some((s: any) => s.id === slotId)).toBe(true);

    requesterMock.current = { id: userAId, role: "CUSTOMER", isStaff: false };

    // 20 concurrent bookings for a slot with capacity 5
    const requests = Array.from({ length: 20 }, (_, i) =>
      createOrder(
        new NextRequest("http://localhost/api/orders", {
          method: "POST",
          body: JSON.stringify({
            items: [{ productId: prodInStockId, quantity: 1 }],
            address: { line1: `${i} Test Road`, city: "Siliguri", state: "WB", pincode: "734001" },
            customerName: `Cust ${i}`,
            customerPhone: "9876543210",
            paymentMethod: "COD",
            slotId,
          }),
        })
      )
    );

    const responses = await Promise.all(requests);
    const succeeded: string[] = [];
    let conflicts = 0;

    for (const res of responses) {
      if (res.status === 201) {
        const body = await res.json();
        succeeded.push(body.order.id);
        createdOrderIds.push(body.order.id);
      } else if (res.status === 409) {
        conflicts += 1;
      }
    }

    expect(succeeded).toHaveLength(5);
    expect(conflicts).toBe(15);

    const slotAfterBook = await db.deliverySlot.findUniqueOrThrow({ where: { id: slotId } });
    expect(slotAfterBook.bookedCount).toBe(5);

    // Cancel one order and verify slot bookedCount drops to 4
    const cancelRes = await cancelOrder(
      new NextRequest(`http://localhost/api/orders/${succeeded[0]}/cancel`, { method: "POST" }),
      { params: Promise.resolve({ id: succeeded[0] }) }
    );
    expect(cancelRes.status).toBe(200);

    const slotAfterCancel = await db.deliverySlot.findUniqueOrThrow({ where: { id: slotId } });
    expect(slotAfterCancel.bookedCount).toBe(4);
  });

  it("credits User.tokenBalance on POS sale when posLoyaltyEnabled is true and skips when false", async () => {
    const actor = {
      id: cashierId,
      name: "Cashier P57",
      role: "CASHIER" as const,
      permissions: ["pos.sale"],
    };

    const beforeBal = (await db.user.findUniqueOrThrow({ where: { id: userAId } })).tokenBalance;

    // 1. Flag disabled (default false) -> 0 tokens earned
    await db.storeConfig.update({ where: { id: "default" }, data: { posLoyaltyEnabled: false } });
    const resDisabled = await createSale(actor, `key-off-${randomUUID()}`, {
      sale: {
        shiftId,
        terminalId,
        partyId: partyWithUserId,
        lines: [{ productId: prodPosId, qtyMilli: 1000 }],
        payments: [{ method: "CASH", amount: 10000, tenderedAmount: 10000 }],
      },
    });
    expect(resDisabled.status).toBe(201);
    createdOrderIds.push((resDisabled.data as any).orderId);

    const balAfterDisabled = (await db.user.findUniqueOrThrow({ where: { id: userAId } })).tokenBalance;
    expect(balAfterDisabled).toBe(beforeBal);

    // 2. Flag enabled -> credits floor(10000 / 1000) = 10 tokens
    await db.storeConfig.update({ where: { id: "default" }, data: { posLoyaltyEnabled: true } });
    const resEnabled = await createSale(actor, `key-on-${randomUUID()}`, {
      sale: {
        shiftId,
        terminalId,
        partyId: partyWithUserId,
        lines: [{ productId: prodPosId, qtyMilli: 1000 }],
        payments: [{ method: "CASH", amount: 10000, tenderedAmount: 10000 }],
      },
    });
    expect(resEnabled.status).toBe(201);
    createdOrderIds.push((resEnabled.data as any).orderId);

    const balAfterEnabled = (await db.user.findUniqueOrThrow({ where: { id: userAId } })).tokenBalance;
    expect(balAfterEnabled).toBe(beforeBal + 10);
  });
});
