const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createOfflineService } = require("../src/offline");
const { createShellCache, isCacheablePosRequest } = require("../src/shellCache");

async function runChaosTests() {
  // 1. 50 offline sales (split tender + loose qty) + offline cash movement + kill mid-sync + replay -> zero duplicates
  {
    let networkOnline = true;
    let blockCounter = 0;
    let killOnSaleSeq = 25;
    const serverOrders = new Map();
    const serverCashMovements = new Map();

    const fakeFetch = async (urlStr, init) => {
      const url = new URL(urlStr);
      if (!networkOnline) throw new Error("ENOTFOUND");

      if (url.pathname.endsWith("/invoice-block")) {
        blockCounter += 1;
        const start = (blockCounter - 1) * 200 + 1;
        return {
          ok: true,
          status: 201,
          json: async () => ({
            terminalId: "term-chaos",
            prefix: "CH",
            fy: "26-27",
            start,
            end: start + 199,
            next: start,
            size: 200,
          }),
        };
      }

      if (url.pathname.endsWith("/catalog")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            serverTime: "2026-12-21T12:00:00.000Z",
            products: [
              {
                id: "p-rice",
                name: "Basmati Rice Loose",
                price: 10000,
                mrp: 11000,
                stockMilli: 100_000,
                isLoose: true,
                qtyStepMilli: 250,
                uom: "KG",
                barcodes: [{ id: "bc-rice", code: "890000000001", unitMultiplierMilli: 1000 }],
                batches: [],
              },
              {
                id: "p-tea",
                name: "Assam Tea 250g",
                price: 5000,
                mrp: 5500,
                stockMilli: 50_000,
                isLoose: false,
                qtyStepMilli: 1000,
                uom: "PCS",
                barcodes: [{ id: "bc-tea", code: "890000000002", unitMultiplierMilli: 1000 }],
                batches: [],
              },
            ],
            tombstones: [],
            nextCursor: null,
          }),
        };
      }

      if (url.pathname.endsWith("/sales")) {
        const key = init.headers["Idempotency-Key"];
        const body = JSON.parse(init.body);
        if (!serverOrders.has(key)) {
          serverOrders.set(key, {
            id: `ord-${serverOrders.size + 1}`,
            invoiceNumber: body.offlineInvoiceNumber,
            body,
          });
        }
        // Simulate process kill after server commits sale #25, before client receives 201
        if (serverOrders.size === killOnSaleSeq) {
          killOnSaleSeq = -1;
          throw new Error("ECONNRESET_MID_SYNC");
        }
        const saved = serverOrders.get(key);
        return {
          ok: true,
          status: 201,
          json: async () => saved,
        };
      }

      if (url.pathname.endsWith("/cash-movements")) {
        const key = init.headers["Idempotency-Key"];
        const body = JSON.parse(init.body);
        if (!serverCashMovements.has(key)) {
          serverCashMovements.set(key, { id: `cm-${serverCashMovements.size + 1}`, ...body });
        }
        return {
          ok: true,
          status: 201,
          json: async () => serverCashMovements.get(key),
        };
      }

      throw new Error(`Unexpected URL ${urlStr}`);
    };

    let fakeNow = Date.now();
    const service = createOfflineService({
      dbPath: ":memory:",
      getConfig: () => ({
        baseUrl: "https://pos.example.com",
        terminalId: "term-chaos",
        terminalToken: "t".repeat(43),
      }),
      fetchImpl: fakeFetch,
      nowFn: () => fakeNow,
    });

    await service.syncNow();
    service.saveOfflineSession({
      terminal: { id: "term-chaos", name: "Chaos Counter", storeId: "main" },
      shift: { id: "shift-chaos", cashierId: "cashier-a", terminalId: "term-chaos" },
      cashier: { id: "cashier-a", name: "Cashier A", role: "CASHIER" },
      offlineGrant: "1893456000000." + "a".repeat(43),
    });

    // Drop network and create 50 offline sales (alternating split tender & loose qty) + 1 petty payout
    networkOnline = false;
    for (let i = 0; i < 50; i += 1) {
      if (i % 2 === 0) {
        // Loose qty 750g rice (0.75 * 10000 = 7500) + split tender (5000 CASH + 2500 UPI)
        service.queueSale({
          terminalId: "term-chaos",
          shiftId: "shift-chaos",
          lines: [{ productId: "p-rice", qtyMilli: 750 }],
          payments: [
            { method: "CASH", amount: 5000, tenderedAmount: 5000 },
            { method: "UPI", amount: 2500, reference: `UPI-${i}` },
          ],
        });
      } else {
        // 1 unit tea (5000) CASH
        service.queueSale({
          terminalId: "term-chaos",
          shiftId: "shift-chaos",
          lines: [{ productId: "p-tea", qtyMilli: 1000 }],
          payments: [{ method: "CASH", amount: 5000, tenderedAmount: 5000 }],
        });
      }
    }

    service.queueCashMovement({
      terminalId: "term-chaos",
      shiftId: "shift-chaos",
      type: "PETTY_PAYOUT",
      amount: 1500,
      category: "tea",
      note: "Staff tea",
    });

    assert.equal(service.getSyncStatus().pending, 51);

    // Reconnect: first sync hits simulated mid-sync kill at #25
    networkOnline = true;
    fakeNow += 120_000;
    await service.syncEngine.pushOutboxOnce();
    assert.equal(serverOrders.size, 25, "Server committed 25 orders before mid-sync drop");
    assert.equal(service.getSyncStatus().pending, 27, "25th order remains PENDING on client because response was lost");

    // Replay: 25th order is idempotently replayed and remaining 25 sales + 1 cash movement sync
    fakeNow += 120_000;
    await service.syncEngine.pushOutboxOnce();
    assert.equal(serverOrders.size, 50, "All 50 orders exist exactly once on server");
    assert.equal(serverCashMovements.size, 1, "Offline cash movement synced once");
    assert.equal(service.getSyncStatus().pending, 0);
    assert.equal(service.getSyncStatus().deadLetters, 0);

    service.close();
  }

  // 2. Dead-letter inspect, retry, and discard
  {
    let shouldFail = true;
    const service = createOfflineService({
      dbPath: ":memory:",
      getConfig: () => ({
        baseUrl: "https://pos.example.com",
        terminalId: "term-dl",
        terminalToken: "t".repeat(43),
      }),
      fetchImpl: async (urlStr) => {
        if (urlStr.endsWith("/invoice-block")) {
          return {
            ok: true,
            status: 201,
            json: async () => ({ terminalId: "term-dl", prefix: "DL", fy: "26-27", start: 1, end: 50, next: 1 }),
          };
        }
        if (urlStr.endsWith("/catalog")) {
          return { ok: true, status: 200, json: async () => ({ serverTime: new Date().toISOString(), products: [], tombstones: [], nextCursor: null }) };
        }
        if (urlStr.endsWith("/sales")) {
          if (shouldFail) {
            return { ok: false, status: 409, json: async () => ({ error: "Simulated conflict" }) };
          }
          return { ok: true, status: 201, json: async () => ({ id: "srv-dl", invoiceNumber: "DL/26-27/000001" }) };
        }
        throw new Error(`Unexpected URL ${urlStr}`);
      },
    });

    await service.syncNow();
    const { localId } = service.queueSale({
      terminalId: "term-dl",
      shiftId: "shift-dl",
      lines: [{ productId: "p-1", qtyMilli: 1000 }],
      payments: [{ method: "CASH", amount: 1000, tenderedAmount: 1000 }],
    });

    await service.syncEngine.pushOutboxOnce();
    assert.equal(service.getSyncStatus().deadLetters, 1);
    const items = service.listOutbox();
    assert.equal(items[0].id, localId);
    assert.equal(items[0].status, "DEAD_LETTER");

    shouldFail = false;
    await service.retryOutboxItem(localId);
    assert.equal(service.getSyncStatus().deadLetters, 0);
    assert.equal(service.getSyncStatus().pending, 0);

    service.close();
  }

  // 3. Shell cache write / read / URL matching
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qc-shell-cache-"));
    try {
      assert.equal(isCacheablePosRequest("https://pos.example.com/admin/pos", "https://pos.example.com"), true);
      assert.equal(isCacheablePosRequest("https://pos.example.com/_next/static/chunks/main.js", "https://pos.example.com"), true);
      assert.equal(isCacheablePosRequest("https://pos.example.com/api/admin/pos/sales", "https://pos.example.com"), false);
      assert.equal(isCacheablePosRequest("https://evil.example.com/admin/pos", "https://pos.example.com"), false);

      const cache = createShellCache(dir);
      const url = "https://pos.example.com/admin/pos";
      assert.equal(cache.has(url), false);
      cache.write(url, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8", "content-encoding": "gzip" },
        body: Buffer.from("<html><body>POS</body></html>"),
      });
      assert.equal(cache.has(url), true);
      const hit = cache.read(url);
      assert.equal(hit.status, 200);
      assert.equal(hit.headers["content-type"], "text/html; charset=utf-8");
      assert.equal(hit.headers["content-encoding"], undefined);
      assert.equal(hit.body.toString("utf8"), "<html><body>POS</body></html>");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  console.log("Desktop offline chaos tests (desktop/test/offline.spec.js) passed.");
}

runChaosTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
