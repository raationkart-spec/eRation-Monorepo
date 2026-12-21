const assert = require("node:assert/strict");
const { createOfflineService } = require("./index");
const { createSyncEngine } = require("./syncEngine");
const { createOfflineStore } = require("./store");
const {
  sanitizeSearchQuery,
  sanitizeBarcode,
  validateQueueSalePayload,
  validateHeldBillInput,
  validateHeldBillId,
} = require("../validation");

async function runTests() {
  // 1. Store creation (SQLite if native binding is built, else memory fallback)
  const storeProbe = createOfflineStore({ dbPath: ":memory:" });
  console.log(`[offline.test] using store kind: ${storeProbe.kind}`);
  storeProbe.close();

  // 2. Test 50 queued sales, network down -> up, all pushed exactly once
  {
    let networkOnline = false;
    const receivedKeys = new Map();
    let blockCounter = 0;

    const fakeFetch = async (urlStr, init) => {
      const url = new URL(urlStr);
      if (url.pathname.endsWith("/invoice-block")) {
        if (!networkOnline) throw new Error("ECONNREFUSED");
        blockCounter += 1;
        const start = (blockCounter - 1) * 200 + 1;
        return {
          ok: true,
          status: 201,
          json: async () => ({
            terminalId: "term-1",
            prefix: "SM",
            fy: "26-27",
            start,
            end: start + 199,
            next: start,
            size: 200,
          }),
        };
      }
      if (url.pathname.endsWith("/catalog")) {
        if (!networkOnline) throw new Error("ECONNREFUSED");
        return {
          ok: true,
          status: 200,
          json: async () => ({
            serverTime: "2026-12-21T10:00:00.000Z",
            products: [
              {
                id: "p-milk",
                name: "Amul Taaza Milk",
                price: 3000,
                mrp: 3000,
                stockMilli: 10000,
                barcodes: [{ id: "bc-1", code: "8901234567890", unitMultiplierMilli: 1000 }],
                batches: [],
              },
            ],
            tombstones: [],
            nextCursor: null,
          }),
        };
      }
      if (url.pathname.endsWith("/sales")) {
        if (!networkOnline) throw new Error("ECONNREFUSED");
        const key = init.headers["Idempotency-Key"];
        const body = JSON.parse(init.body);
        const count = (receivedKeys.get(key) || 0) + 1;
        receivedKeys.set(key, count);
        return {
          ok: true,
          status: 201,
          json: async () => ({
            id: `srv-${key}`,
            invoiceNumber: body.offlineInvoiceNumber,
          }),
        };
      }
      throw new Error(`Unexpected URL ${urlStr}`);
    };

    const service = createOfflineService({
      dbPath: ":memory:",
      getConfig: () => ({
        baseUrl: "https://pos.example.com",
        terminalId: "term-1",
        terminalToken: "t".repeat(43),
      }),
      fetchImpl: fakeFetch,
    });

    // Seed initial invoice block while online, then go offline
    networkOnline = true;
    await service.syncNow();
    assert.equal(service.getCatalog().length, 1);
    assert.equal(service.searchProducts("doodh")[0].id, "p-milk");
    assert.equal(service.findByBarcode("8901234567890").product.id, "p-milk");

    networkOnline = false;
    const queued = [];
    for (let i = 0; i < 50; i += 1) {
      queued.push(
        service.queueSale({
          terminalId: "term-1",
          shiftId: "shift-1",
          lines: [{ productId: "p-milk", qtyMilli: 1000 }],
          payments: [{ method: "CASH", amount: 3000, tenderedAmount: 3000 }],
        }),
      );
    }
    assert.equal(queued.length, 50);
    assert.equal(queued[0].invoiceNumber, "SM/26-27/000001");
    assert.equal(queued[49].invoiceNumber, "SM/26-27/000050");
    assert.equal(service.getSyncStatus().pending, 50);

    // Network comes back up
    networkOnline = true;
    await service.notifyOnline();
    assert.equal(service.getSyncStatus().pending, 0);
    assert.equal(service.getSyncStatus().deadLetters, 0);
    assert.equal(receivedKeys.size, 50);
    for (const count of receivedKeys.values()) {
      assert.equal(count, 1);
    }
    service.close();
  }

  // 3. Kill mid-push (exception after 2xx before markOutboxSent) -> replay -> no duplicates
  {
    const store = createOfflineStore({ dbPath: ":memory:" });
    store.setInvoiceBlock({ terminalId: "term-1", prefix: "SM", fy: "26-27", start: 1, end: 200 });

    const serverOrdersByKey = new Map();
    const fakeFetch = async (_url, init) => {
      const key = init.headers["Idempotency-Key"];
      const body = JSON.parse(init.body);
      if (!serverOrdersByKey.has(key)) {
        serverOrdersByKey.set(key, { id: `ord-${serverOrdersByKey.size + 1}`, invoiceNumber: body.offlineInvoiceNumber });
      }
      return {
        ok: true,
        status: 201,
        json: async () => serverOrdersByKey.get(key),
      };
    };

    const { invoiceNumber } = store.allocateOfflineInvoiceNumber();
    store.enqueueSale({
      localId: "local-crash-1",
      idempotencyKey: "idem-crash-1",
      payload: {
        terminalId: "term-1",
        shiftId: "shift-1",
        idempotencyKey: "idem-crash-1",
        isOffline: true,
        offlineInvoiceNumber: invoiceNumber,
        createdAtClient: new Date().toISOString(),
        lines: [{ productId: "p-1", qtyMilli: 1000 }],
        payments: [{ method: "CASH", amount: 1000, tenderedAmount: 1000 }],
      },
    });

    // Simulate crash right when markOutboxSent is called
    const origMarkSent = store.markOutboxSent.bind(store);
    store.markOutboxSent = () => {
      throw new Error("Simulated process kill mid-push");
    };
    const engine1 = createSyncEngine({
      store,
      fetchImpl: fakeFetch,
      getConfig: () => ({ baseUrl: "https://pos.example.com", terminalId: "term-1", terminalToken: "t".repeat(43) }),
    });
    await assert.rejects(() => engine1.pushOutboxOnce(), /Simulated process kill/);
    assert.equal(store.getSyncStats().pending, 1);

    // Restart with new engine; replay uses same idempotencyKey -> still 1 order on server
    store.markOutboxSent = origMarkSent;
    const engine2 = createSyncEngine({
      store,
      fetchImpl: fakeFetch,
      getConfig: () => ({ baseUrl: "https://pos.example.com", terminalId: "term-1", terminalToken: "t".repeat(43) }),
    });
    await engine2.pushOutboxOnce();
    assert.equal(store.getSyncStats().pending, 0);
    assert.equal(serverOrdersByKey.size, 1);
    store.close();
  }

  // 4. 409 dead-letter & block top-up threshold (< 50 remaining)
  {
    const store = createOfflineStore({ dbPath: ":memory:" });
    store.setInvoiceBlock({ terminalId: "term-1", prefix: "SM", fy: "26-27", start: 1, end: 200, next: 160 });
    // 200 - 160 + 1 = 41 remaining (< 50)
    let blockRequested = false;
    const fakeFetch = async (urlStr) => {
      if (urlStr.includes("/invoice-block")) {
        blockRequested = true;
        return {
          ok: true,
          status: 201,
          json: async () => ({
            terminalId: "term-1",
            prefix: "SM",
            fy: "26-27",
            start: 201,
            end: 400,
            next: 201,
            size: 200,
          }),
        };
      }
      if (urlStr.includes("/sales")) {
        return {
          ok: false,
          status: 409,
          json: async () => ({ error: "Idempotency key already used for a different checkout" }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ serverTime: new Date().toISOString(), products: [], tombstones: [], nextCursor: null }),
      };
    };

    store.enqueueSale({
      localId: "local-409",
      idempotencyKey: "idem-409-mismatch",
      payload: { terminalId: "term-1", shiftId: "shift-1", lines: [], payments: [] },
    });

    const engine = createSyncEngine({
      store,
      fetchImpl: fakeFetch,
      getConfig: () => ({ baseUrl: "https://pos.example.com", terminalId: "term-1", terminalToken: "t".repeat(43) }),
    });
    await engine.syncTick();
    assert.equal(blockRequested, true);
    assert.equal(store.getInvoiceBlock().start, 201);
    assert.equal(store.getSyncStats().deadLetters, 1);
    assert.equal(store.getSyncStats().pending, 0);
    store.close();
  }

  // 5. Held bills & IPC validation
  {
    const store = createOfflineStore({ dbPath: ":memory:" });
    store.saveHeldBill({ id: "bill-1", label: "Table 1", payload: { items: [{ productId: "p-1", qtyMilli: 1000 }] } });
    assert.equal(store.listHeldBills().length, 1);
    assert.equal(store.deleteHeldBill("bill-1"), true);
    assert.equal(store.listHeldBills().length, 0);
    store.close();

    assert.equal(sanitizeSearchQuery("  doodh\x00 "), "doodh");
    assert.equal(sanitizeBarcode(" 890123 "), "890123");
    assert.equal(validateQueueSalePayload({ terminalId: "t1", shiftId: "s1", lines: [{ productId: "p1", qtyMilli: 1000 }], payments: [] }).valid, true);
    assert.equal(validateQueueSalePayload({ terminalId: "", shiftId: "s1", lines: [], payments: [] }).valid, false);
    assert.equal(validateHeldBillId("bill_1-a"), true);
    assert.equal(validateHeldBillId("bad id!"), false);
    assert.equal(validateHeldBillInput({ id: "b1", label: "Hold", payload: {} }).valid, true);
  }

  console.log("Desktop offline engine tests passed.");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
