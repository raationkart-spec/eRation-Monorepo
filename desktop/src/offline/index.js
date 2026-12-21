const { randomUUID } = require("node:crypto");
const { createOfflineStore } = require("./store");
const { createSyncEngine } = require("./syncEngine");

function createOfflineService({
  dbPath,
  forceMemory = false,
  getConfig,
  fetchImpl,
  onEvent = () => {},
  pollIntervalMs,
  blockThreshold,
  blockSize,
} = {}) {
  const store = createOfflineStore({ dbPath, forceMemory });
  const syncEngine = createSyncEngine({
    store,
    fetchImpl,
    getConfig: getConfig || (() => ({})),
    onEvent,
    pollIntervalMs,
    blockThreshold,
    blockSize,
  });

  function queueSale(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Sale payload must be an object");
    }
    const localId = randomUUID();
    const idempotencyKey =
      typeof payload.idempotencyKey === "string" && payload.idempotencyKey.trim().length >= 8
        ? payload.idempotencyKey.trim()
        : `off-${localId}`;
    const { invoiceNumber } = store.allocateOfflineInvoiceNumber();
    const createdAtClient = payload.createdAtClient || new Date().toISOString();

    const fullPayload = {
      ...payload,
      idempotencyKey,
      isOffline: true,
      offlineInvoiceNumber: invoiceNumber,
      createdAtClient,
    };

    const deductStockItems = Array.isArray(payload.lines)
      ? payload.lines.map((l) => ({ productId: l.productId, qtyMilli: l.qtyMilli }))
      : [];

    store.enqueueSale({
      localId,
      idempotencyKey,
      payload: fullPayload,
      deductStockItems,
    });

    // Best-effort background push if online; errors are handled inside syncEngine
    void syncEngine.pushOutboxOnce().catch(() => {});

    return { localId, invoiceNumber };
  }

  return {
    store,
    syncEngine,
    getCatalog: (opts) => store.getCatalog(opts),
    searchProducts: (q, limit) => store.searchProducts(q, limit),
    findByBarcode: (code) => store.findByBarcode(code),
    queueSale,
    getSyncStatus: () => syncEngine.getSyncStatus(),
    listHeldBills: () => store.listHeldBills(),
    saveHeldBill: (bill) => store.saveHeldBill(bill),
    deleteHeldBill: (id) => store.deleteHeldBill(id),
    syncNow: () => syncEngine.syncTick(),
    notifyOnline: () => syncEngine.notifyOnline(),
    startSync: () => syncEngine.start(),
    stopSync: () => syncEngine.stop(),
    close: () => {
      syncEngine.stop();
      store.close();
    },
  };
}

module.exports = { createOfflineService };
