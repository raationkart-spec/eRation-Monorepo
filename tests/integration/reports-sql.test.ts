import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { salesSummary } from "@/lib/reports/definitions/sales-summary";
import { paymentModes } from "@/lib/reports/definitions/payment-modes";
import { categorySales } from "@/lib/reports/definitions/category-sales";
import { itemSales } from "@/lib/reports/definitions/item-sales";
import { hourlyHeatmap } from "@/lib/reports/definitions/hourly-heatmap";
import { parseReportParams } from "@/lib/reports/run";

const url = process.env.TEST_DATABASE_URL;
const safe =
  Boolean(url) && (url!.includes("test") || url!.includes("localhost") || url!.includes("127.0.0.1")) && !url!.toLowerCase().includes("prod");

(safe ? describe : describe.skip)("report SQL against real Postgres", () => {
  let prisma: PrismaClient;
  const tag = `rpt${Date.now()}`;
  const catSlug = `${tag}-cat`;
  const prodId = `${tag}-prod`;

  async function mkOrder(n: string, at: string, channel: "POS" | "ONLINE_WEB", status: "DELIVERED" | "CANCELLED", opts: {
    subtotal: number; discount?: number; total: number; pay?: { method: "CASH" | "UPI" | "COD"; amount: number }[];
  }) {
    await prisma.order.create({
      data: {
        orderNumber: `${tag}-${n}`, channel, status, customerName: "T", customerPhone: "9", addressLine: "x",
        subtotal: opts.subtotal, discount: opts.discount ?? 0, deliveryFee: 0, total: opts.total,
        createdAt: new Date(at),
        items: { create: [{ productId: prodId, name: "Test Rice", unit: "1 kg", emoji: "x", price: opts.subtotal, mrp: opts.subtotal, quantity: 1, qtyMilli: 1000, subtotal: opts.subtotal }] },
        payments: { create: (opts.pay ?? []).map((p) => ({ ...p, status: "COLLECTED" as const, paidAt: new Date(at) })) },
      },
    });
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await prisma.category.create({ data: { name: "Rpt Cat", slug: catSlug, emoji: "x" } });
    await prisma.product.create({ data: { id: prodId, name: "Test Rice", slug: `${tag}-rice`, categorySlug: catSlug, unit: "1 kg", emoji: "x", mrp: 100, price: 100 } });
    // IST Mar 10: two bills (one at 23:59:59 IST = 18:29:59Z). IST Mar 11: bill at 00:00:00 IST. Cancelled bill excluded.
    await mkOrder("a", "2025-03-10T04:30:00Z", "POS", "DELIVERED", { subtotal: 10000, discount: 500, total: 9500, pay: [{ method: "CASH", amount: 9500 }] });
    await mkOrder("b", "2025-03-10T18:29:59Z", "ONLINE_WEB", "DELIVERED", { subtotal: 20000, total: 20000, pay: [{ method: "UPI", amount: 12000 }, { method: "COD", amount: 8000 }] });
    await mkOrder("c", "2025-03-10T18:30:00Z", "POS", "DELIVERED", { subtotal: 5000, total: 5000, pay: [{ method: "CASH", amount: 5000 }] });
    await mkOrder("x", "2025-03-10T06:00:00Z", "POS", "CANCELLED", { subtotal: 99900, total: 99900, pay: [{ method: "CASH", amount: 99900 }] });
  });

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { orderNumber: { startsWith: tag } } });
    await prisma.product.deleteMany({ where: { id: prodId } });
    await prisma.category.deleteMany({ where: { slug: catSlug } });
    await prisma.$disconnect();
  });

  const params = <P>(def: any, extra: Record<string, string> = {}) =>
    parseReportParams(def, { from: "2025-03-10", to: "2025-03-11", ...extra }) as any;

  it("sales summary groups by IST day, excludes cancelled, splits channels", async () => {
    const rows = await salesSummary.run(prisma, params(salesSummary));
    expect(rows.map((r) => r.date)).toEqual(["2025-03-10", "2025-03-11"]);
    const [d10, d11] = rows;
    expect(d10).toMatchObject({ bills: 2, gross: 30000, discounts: 500, net: 29500, total: 29500, avgBill: 14750, posBills: 1, posTotal: 9500, webBills: 1, webTotal: 20000, mobileBills: 0 });
    expect(d11).toMatchObject({ bills: 1, gross: 5000, net: 5000, posBills: 1 });
  });

  it("channel filter narrows the summary", async () => {
    const rows = await salesSummary.run(prisma, params(salesSummary, { channel: "ONLINE_WEB" }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ date: "2025-03-10", bills: 1, total: 20000 });
  });

  it("payment modes totals per day", async () => {
    const rows = await paymentModes.run(prisma, params(paymentModes));
    expect(rows[0]).toMatchObject({ date: "2025-03-10", cash: 9500, upi: 12000, cod: 8000, card: 0, other: 0, total: 29500, payments: 3 });
    expect(rows[1]).toMatchObject({ date: "2025-03-11", cash: 5000, total: 5000 });
  });

  it("category, item and heatmap reports", async () => {
    const cats = await categorySales.run(prisma, params(categorySales));
    expect(cats).toHaveLength(1);
    expect(cats[0]).toMatchObject({ category: "Rpt Cat", qty: 3, bills: 3, revenue: 35000, share: 100 });
    const items = await itemSales.run(prisma, params(itemSales));
    expect(items[0]).toMatchObject({ item: "Test Rice", qty: 3000, profit: null, revenue: 35000 });
    const heat = await hourlyHeatmap.run(prisma, params(hourlyHeatmap));
    // 04:30Z = 10:00 IST Mon (2025-03-10 is a Monday); 18:29:59Z = 23:59 IST Mon; 18:30Z = 00:00 IST Tue
    const cell = (dow: number, hour: number) => heat.find((r) => r.dow === dow && r.hour === hour);
    expect(cell(1, 10)).toMatchObject({ bills: 1, sales: 9500, day: "Mon" });
    expect(cell(1, 23)).toMatchObject({ bills: 1, sales: 20000 });
    expect(cell(2, 0)).toMatchObject({ bills: 1, sales: 5000 });
  });
});
