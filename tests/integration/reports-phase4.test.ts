import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import * as XLSX from "xlsx";
import { cashBook } from "@/lib/reports/definitions/cash-book";
import { cashflowStatement } from "@/lib/reports/definitions/cashflow-statement";
import { dayBook } from "@/lib/reports/definitions/day-book";
import { stockSummary } from "@/lib/reports/definitions/stock-summary";
import { stockLedger } from "@/lib/reports/definitions/stock-ledger";
import { partyAgeing } from "@/lib/reports/definitions/party-ageing";
import { expensePetty } from "@/lib/reports/definitions/expense-petty";
import { monthlyPnl } from "@/lib/reports/definitions/monthly-pnl";
import { buildCaPackWorkbook } from "@/lib/reports/ca-pack";
import { buildOwnerDigest, formatDigestWhatsAppText } from "@/lib/reports/owner-digest";
import { parseReportParams } from "@/lib/reports/run";

const url = process.env.TEST_DATABASE_URL;
const safe =
  Boolean(url) &&
  (url!.includes("test") || url!.includes("localhost") || url!.includes("127.0.0.1")) &&
  !url!.toLowerCase().includes("prod");

(safe ? describe : describe.skip)("Phase 4 reports, CA pack & owner digest against real Postgres", () => {
  let prisma: PrismaClient;
  const tag = `p4_${Date.now()}`;
  const catSlug = `${tag}-cat`;
  const prodA = `${tag}-prod-a`;
  const prodB = `${tag}-prod-b`;
  const prodNeg = `${tag}-prod-neg`;
  const userId = `${tag}-cashier`;
  const termId = `${tag}-term`;
  const shiftId = `${tag}-shift`;
  const custId = `${tag}-cust`;
  const suppId = `${tag}-supp`;
  const purchaseId = `${tag}-purch`;

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });

    await prisma.category.create({ data: { name: "P4 Cat", slug: catSlug, emoji: "📦" } });
    await prisma.user.create({
      data: { id: userId, name: "Raju Cashier", email: `${tag}@example.com`, role: "CASHIER" },
    });
    await prisma.terminal.create({
      data: { id: termId, name: "Counter 1", deviceFingerprint: `${tag}-fp` },
    });
    await prisma.shift.create({
      data: {
        id: shiftId,
        terminalId: termId,
        cashierId: userId,
        openingFloat: 50000,
        expectedCash: 62000,
        countedCash: 62000,
        variance: 0,
        status: "CLOSED",
        openedAt: new Date("2025-04-10T03:00:00Z"),
        closedAt: new Date("2025-04-10T14:00:00Z"),
      },
    });

    await prisma.product.createMany({
      data: [
        {
          id: prodA,
          name: "Basmati Rice",
          slug: `${tag}-rice`,
          categorySlug: catSlug,
          unit: "1 kg",
          emoji: "🍚",
          uom: "KG",
          mrp: 12000,
          price: 10000,
          avgCost: 8000,
          costPrice: 8000,
          stockMilli: 2500,
          lowStockMilli: 5000,
        },
        {
          id: prodB,
          name: "Soap Bar",
          slug: `${tag}-soap`,
          categorySlug: catSlug,
          unit: "1 pc",
          emoji: "🧼",
          uom: "PCS",
          mrp: 4000,
          price: 3500,
          avgCost: null,
          costPrice: null,
          stockMilli: 10000,
          lowStockMilli: 2000,
        },
        {
          id: prodNeg,
          name: "Negative Sugar",
          slug: `${tag}-sugar`,
          categorySlug: catSlug,
          unit: "1 kg",
          emoji: "🧂",
          uom: "KG",
          mrp: 5000,
          price: 4500,
          avgCost: 4000,
          stockMilli: -1000,
          lowStockMilli: 2000,
        },
      ],
    });

    // Cashbook entries: opening before 2025-04-10 IST, and entries on 2025-04-10 IST
    await prisma.cashbookEntry.createMany({
      data: [
        {
          id: `${tag}-cb1`,
          account: "CASH_DRAWER",
          direction: "IN",
          amount: 50000,
          type: "OPENING",
          note: "Prev day closing",
          actorId: userId,
          createdAt: new Date("2025-04-09T10:00:00Z"),
        },
        {
          id: `${tag}-cb2`,
          account: "CASH_DRAWER",
          direction: "IN",
          amount: 20000,
          type: "SALE",
          note: "Cash sale",
          actorId: userId,
          shiftId,
          createdAt: new Date("2025-04-10T05:00:00Z"),
        },
        {
          id: `${tag}-cb3`,
          account: "CASH_DRAWER",
          direction: "OUT",
          amount: 3000,
          type: "PETTY_PAYOUT",
          category: "tea",
          paidTo: "Chaiwala",
          actorId: userId,
          shiftId,
          createdAt: new Date("2025-04-10T06:00:00Z"),
        },
        {
          id: `${tag}-cb4`,
          account: "CASH_DRAWER",
          direction: "OUT",
          amount: 5000,
          type: "EXPENSE",
          category: "transport",
          paidTo: "Auto",
          actorId: userId,
          shiftId,
          attachmentUrl: "https://example.com/exp.jpg",
          createdAt: new Date("2025-04-10T07:00:00Z"),
        },
        {
          id: `${tag}-cb5`,
          account: "UPI",
          direction: "IN",
          amount: 15000,
          type: "SALE",
          note: "UPI sale",
          actorId: userId,
          createdAt: new Date("2025-04-10T08:00:00Z"),
        },
      ],
    });

    // Orders: 1 costed sale + 1 uncosted line + 1 sale return
    await prisma.order.create({
      data: {
        orderNumber: `${tag}-ORD-1`,
        invoiceNumber: `${tag}-SM-001`,
        channel: "POS",
        type: "SALE",
        status: "DELIVERED",
        customerName: "Amit Kumar",
        customerPhone: "9876543210",
        addressLine: "Siliguri",
        subtotal: 25000,
        discount: 0,
        deliveryFee: 0,
        total: 25000,
        createdAt: new Date("2025-04-10T05:00:00Z"),
        items: {
          create: [
            {
              productId: prodA,
              name: "Basmati Rice",
              unit: "1 kg",
              emoji: "🍚",
              price: 10000,
              mrp: 12000,
              quantity: 2,
              qtyMilli: 1500, // 1.5 kg * 8000 = 12000 cost
              costAtSale: 8000,
              subtotal: 15000,
            },
            {
              productId: prodB,
              name: "Soap Bar",
              unit: "1 pc",
              emoji: "🧼",
              price: 5000,
              mrp: 5000,
              quantity: 2,
              qtyMilli: 2000,
              costAtSale: null, // uncosted line!
              subtotal: 10000,
            },
          ],
        },
        payments: {
          create: [
            { method: "CASH", amount: 20000, status: "COLLECTED", paidAt: new Date("2025-04-10T05:00:00Z") },
            { method: "UPI", amount: 5000, status: "COLLECTED", paidAt: new Date("2025-04-10T05:00:00Z") },
          ],
        },
      },
    });

    await prisma.order.create({
      data: {
        orderNumber: `${tag}-RET-1`,
        invoiceNumber: `${tag}-SR-001`,
        channel: "POS",
        type: "SALE_RETURN",
        status: "DELIVERED",
        customerName: "Amit Kumar",
        customerPhone: "9876543210",
        addressLine: "Siliguri",
        subtotal: 5000,
        discount: 0,
        deliveryFee: 0,
        total: 5000,
        createdAt: new Date("2025-04-10T09:00:00Z"),
        items: {
          create: [
            {
              productId: prodA,
              name: "Basmati Rice",
              unit: "1 kg",
              emoji: "🍚",
              price: 10000,
              mrp: 12000,
              quantity: 1,
              qtyMilli: 500, // 0.5 kg * 8000 = 4000 cost returned
              costAtSale: 8000,
              subtotal: 5000,
            },
          ],
        },
      },
    });

    // Parties + FIFO ageing entries (asOf = 2025-04-10)
    // Cust balance = 35000:
    // Debits: 10000 (100d ago: 2024-12-31), 15000 (65d ago: 2025-02-04), 12000 (35d ago: 2025-03-06), 10000 (5d ago: 2025-04-05)
    // Total debits = 47000; Payment IN = 12000 -> FIFO wipes 10000 (100d) + 2000 of 15000 (65d)
    // Remaining: 13000 in 61-90, 12000 in 31-60, 10000 in 0-30. Sum = 35000!
    await prisma.party.create({
      data: { id: custId, type: "CUSTOMER", name: "Sita Devi", phone: `${tag}-1`, balance: 35000 },
    });
    await prisma.partyLedgerEntry.createMany({
      data: [
        { id: `${tag}-ple1`, partyId: custId, type: "SALE", debit: 10000, credit: 0, balanceAfter: 10000, createdAt: new Date("2024-12-31T06:00:00Z") },
        { id: `${tag}-ple2`, partyId: custId, type: "SALE", debit: 15000, credit: 0, balanceAfter: 25000, createdAt: new Date("2025-02-04T06:00:00Z") },
        { id: `${tag}-ple3`, partyId: custId, type: "SALE", debit: 12000, credit: 0, balanceAfter: 37000, createdAt: new Date("2025-03-06T06:00:00Z") },
        { id: `${tag}-ple4`, partyId: custId, type: "SALE", debit: 10000, credit: 0, balanceAfter: 47000, createdAt: new Date("2025-04-05T06:00:00Z") },
        { id: `${tag}-ple5`, partyId: custId, type: "PAYMENT_IN", debit: 0, credit: 12000, balanceAfter: 35000, createdAt: new Date("2025-04-10T10:00:00Z") },
      ],
    });

    await prisma.party.create({
      data: { id: suppId, type: "SUPPLIER", name: "Wholesale Mart", phone: `${tag}-2`, balance: -40000 },
    });
    await prisma.partyLedgerEntry.create({
      data: { id: `${tag}-ple6`, partyId: suppId, type: "PURCHASE", debit: 0, credit: 40000, balanceAfter: -40000, createdAt: new Date("2025-04-08T06:00:00Z") },
    });

    await prisma.purchase.create({
      data: {
        id: purchaseId,
        supplierId: suppId,
        billNo: `${tag}-PB-1`,
        billDate: new Date("2025-04-10"),
        subtotal: 40000,
        total: 40000,
        status: "POSTED",
        createdAt: new Date("2025-04-10T11:00:00Z"),
      },
    });

    // Stock movements for cursor pagination
    await prisma.stockMovement.createMany({
      data: [
        { id: `${tag}-sm1`, productId: prodA, deltaMilli: 5000, beforeMilli: 0, afterMilli: 5000, type: "RESTOCK_PURCHASE", createdAt: new Date("2025-04-10T04:00:00Z") },
        { id: `${tag}-sm2`, productId: prodA, deltaMilli: -1500, beforeMilli: 5000, afterMilli: 3500, type: "SALE_POS", createdAt: new Date("2025-04-10T05:00:00Z") },
        { id: `${tag}-sm3`, productId: prodA, deltaMilli: -1000, beforeMilli: 3500, afterMilli: 2500, type: "MANUAL_ADJUSTMENT", createdAt: new Date("2025-04-10T06:00:00Z") },
      ],
    });
  });

  afterAll(async () => {
    await prisma.stockMovement.deleteMany({ where: { productId: { in: [prodA, prodB, prodNeg] } } });
    await prisma.purchase.deleteMany({ where: { id: purchaseId } });
    await prisma.partyLedgerEntry.deleteMany({ where: { partyId: { in: [custId, suppId] } } });
    await prisma.party.deleteMany({ where: { id: { in: [custId, suppId] } } });
    await prisma.order.deleteMany({ where: { orderNumber: { startsWith: tag } } });
    await prisma.cashbookEntry.deleteMany({ where: { id: { startsWith: tag } } });
    await prisma.shift.deleteMany({ where: { id: shiftId } });
    await prisma.terminal.deleteMany({ where: { id: termId } });
    await prisma.product.deleteMany({ where: { id: { in: [prodA, prodB, prodNeg] } } });
    await prisma.category.deleteMany({ where: { slug: catSlug } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  const p = <T>(def: any, extra: Record<string, string> = {}) =>
    parseReportParams(def, { from: "2025-04-10", to: "2025-04-10", ...extra }) as any;

  it("P4-0 cash book computes opening balance and running balances via SQL window function", async () => {
    const rows = await cashBook.run(prisma, p(cashBook, { account: "CASH_DRAWER" }));
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ type: "OPENING", balance: 50000 });
    expect(rows[1]).toMatchObject({ type: "SALE", inAmount: 20000, balance: 70000 });
    expect(rows[2]).toMatchObject({ type: "PETTY_PAYOUT", outAmount: 3000, balance: 67000 });
    expect(rows[3]).toMatchObject({ type: "EXPENSE", outAmount: 5000, balance: 62000 });
  });

  it("P4-0 cashflow statement reuses getCashflow for opening and closing", async () => {
    const rows = await cashflowStatement.run(prisma, p(cashflowStatement));
    const drawerRows = rows.filter((r) => r.account === "CASH_DRAWER");
    expect(drawerRows.find((r) => r.section === "Opening")?.amount).toBe(50000);
    expect(drawerRows.find((r) => r.label === "Total inflows")?.amount).toBe(20000);
    expect(drawerRows.find((r) => r.label === "Total outflows")?.amount).toBe(8000);
    expect(drawerRows.find((r) => r.section === "Closing")?.amount).toBe(62000);

    const combined = rows.filter((r) => r.account === "COMBINED");
    expect(combined.find((r) => r.section === "Opening")?.amount).toBe(50000);
    expect(combined.find((r) => r.label === "Total inflows")?.amount).toBe(35000);
    expect(combined.find((r) => r.label === "Total outflows")?.amount).toBe(8000);
    expect(combined.find((r) => r.section === "Closing")?.amount).toBe(77000);
  });

  it("P4-1 day book lists sales, returns, purchases, payments, expenses and petty in time order", async () => {
    const rows = await dayBook.run(prisma, p(dayBook));
    const types = rows.map((r) => r.voucherType);
    expect(types).toContain("Sale");
    expect(types).toContain("Sale Return");
    expect(types).toContain("Purchase");
    expect(types).toContain("Payment In");
    expect(types).toContain("Expense");
    expect(types).toContain("Petty Payout");
    expect(rows.find((r) => r.voucherType === "Sale")?.voucherNo).toBe(`${tag}-SM-001`);
  });

  it("P4-5 stock summary computes avgCost and MRP valuation and filters low/negative", async () => {
    const all = await stockSummary.run(prisma, p(stockSummary, { category: catSlug }));
    expect(all).toHaveLength(3);
    const rice = all.find((r) => r.name === "Basmati Rice");
    expect(rice).toMatchObject({ qty: 2500, qtyUom: "kg", avgCostValue: 20000, mrpValue: 30000 });

    const low = await stockSummary.run(prisma, p(stockSummary, { category: catSlug, stockFilter: "low" }));
    expect(low.map((r) => r.name).sort()).toEqual(["Basmati Rice", "Negative Sugar"]);

    const neg = await stockSummary.run(prisma, p(stockSummary, { category: catSlug, stockFilter: "negative" }));
    expect(neg.map((r) => r.name)).toEqual(["Negative Sugar"]);
  });

  it("P4-6 stock ledger returns running balance and supports cursor pagination", async () => {
    const page1 = await stockLedger.run(prisma, p(stockLedger, { productId: prodA, limit: "2" }));
    expect(page1).toHaveLength(2);
    expect(page1[0]).toMatchObject({ delta: 5000, balance: 5000 });
    expect(page1[1]).toMatchObject({ delta: -1500, balance: 3500 });

    const page2 = await stockLedger.run(
      prisma,
      p(stockLedger, { productId: prodA, limit: "2", cursor: String(page1[1].cursor) })
    );
    expect(page2).toHaveLength(1);
    expect(page2[0]).toMatchObject({ delta: -1000, balance: 2500 });
  });

  it("P4-7 party ageing computes FIFO buckets for receivables and payables", async () => {
    const recv = await partyAgeing.run(prisma, p(partyAgeing, { view: "receivables" }));
    const sita = recv.find((r) => r.name === "Sita Devi");
    expect(sita).toMatchObject({
      b0_30: 10000,
      b31_60: 12000,
      b61_90: 13000,
      b90Plus: 0,
      total: 35000,
    });

    const pay = await partyAgeing.run(prisma, p(partyAgeing, { view: "payables" }));
    const supp = pay.find((r) => r.name === "Wholesale Mart");
    expect(supp).toMatchObject({ b0_30: 40000, total: 40000 });
  });

  it("P4-10 expense/petty and monthly P&L compute correct math and flag uncosted lines", async () => {
    const exp = await expensePetty.run(prisma, p(expensePetty));
    expect(exp.find((r) => r.category === "transport")?.expenseAmount).toBe(5000);
    expect(exp.find((r) => r.category === "tea")?.pettyAmount).toBe(3000);

    const pnl = await monthlyPnl.run(prisma, p(monthlyPnl));
    // Net sales: 25000 - 5000 = 20000
    // COGS: (1.5kg * 8000) - (0.5kg * 8000) = 12000 - 4000 = 8000
    // Expenses: 3000 + 5000 = 8000
    // Net profit: 20000 - 8000 - 8000 = 4000
    expect(pnl).toHaveLength(1);
    expect(pnl[0]).toMatchObject({
      month: "2025-04",
      netSales: 20000,
      cogs: 8000,
      grossProfit: 12000,
      expenses: 8000,
      netProfit: 4000,
      uncostedLines: 1,
    });
    expect(String(pnl[0].uncostedFlag)).toContain("1 line(s) missing cost");
  });

  it("P4-8 CA export pack generates xlsx with all 5 expected sheets and rows", async () => {
    const buf = await buildCaPackWorkbook(prisma, "2025-04");
    const wb = XLSX.read(buf, { type: "buffer" });
    expect(wb.SheetNames).toEqual([
      "Sales register",
      "Returns register",
      "Purchase register",
      "Expense register",
      "Cash book summary",
    ]);
    const salesSheet = XLSX.utils.sheet_to_json<any[]>(wb.Sheets["Sales register"], { header: 1 });
    expect(salesSheet.some((r) => r[0] === `${tag}-SM-001`)).toBe(true);
    const purchaseSheet = XLSX.utils.sheet_to_json<any[]>(wb.Sheets["Purchase register"], { header: 1 });
    expect(purchaseSheet.some((r) => r[1] === `${tag}-PB-1`)).toBe(true);
    const expSheet = XLSX.utils.sheet_to_json<any[]>(wb.Sheets["Expense register"], { header: 1 });
    expect(expSheet.length).toBeGreaterThanOrEqual(3); // header + 2 rows
  });

  it("P4-13 owner digest builds daily summary and WhatsApp text", async () => {
    const digest = await buildOwnerDigest(prisma, "2025-04-10", "Semart");
    expect(digest.sales).toBe(20000);
    expect(digest.billsCount).toBe(1);
    expect(digest.profit).toBe(2000); // costed profit: (15000 - 12000) - (5000 - 4000), uncosted Soap excluded
    expect(digest.uncostedLines).toBe(1);
    expect(digest.expensesTotal).toBe(5000);
    expect(digest.pettyByCategory).toEqual([{ category: "tea", amount: 3000 }]);
    expect(digest.closedShifts).toHaveLength(1);
    expect(digest.topOutstandingParties.some((pt) => pt.name === "Sita Devi")).toBe(true);

    const wa = formatDigestWhatsAppText(digest);
    expect(wa).toContain("*Semart — Daily Summary (2025-04-10)*");
    expect(wa).toContain("Sita Devi");
  });
});
