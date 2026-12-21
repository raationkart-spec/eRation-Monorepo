const { expandQuery, scoreMatch } = require("./synonyms");
const { formatInvoiceNumber } = require("./sqliteStore");

/**
 * Pure-JS in-memory implementation of the offline store interface.
 * Used when better-sqlite3 native bindings are unavailable in the host environment.
 */
function createMemoryStore() {
  const products = new Map();
  const barcodesByCode = new Map();
  const parties = new Map();
  const settings = new Map();
  const heldBills = new Map();
  const outbox = [];
  const syncState = new Map();
  let invoiceBlock = null;
  let seqCounter = 0;

  return {
    kind: "memory",
    applyCatalogDelta({ products: incoming = [], tombstones = [], parties: incomingParties, serverTime }) {
      for (const p of incoming) {
        const prev = products.get(p.id);
        if (prev) {
          for (const b of prev.barcodes || []) {
            barcodesByCode.delete(b.code);
          }
        }
        const normalized = {
          id: p.id,
          name: p.name,
          slug: p.slug ?? null,
          brand: p.brand ?? null,
          tags: Array.isArray(p.tags) ? p.tags : [],
          price: p.price,
          mrp: p.mrp,
          wholesalePrice: p.wholesalePrice ?? null,
          wholesaleMinQtyMilli: p.wholesaleMinQtyMilli ?? null,
          stockMilli: p.stockMilli ?? 0,
          qtyStepMilli: p.qtyStepMilli ?? 1000,
          uom: p.uom ?? "PCS",
          isLoose: Boolean(p.isLoose),
          trackBatch: Boolean(p.trackBatch),
          unit: p.unit ?? "pc",
          emoji: p.emoji ?? null,
          imageUrl: p.imageUrl ?? null,
          barcode: p.barcode ?? null,
          itemCode: p.itemCode ?? null,
          barcodeSymbology: p.barcodeSymbology ?? null,
          isActive: p.isActive !== false,
          categorySlug: p.categorySlug ?? null,
          sortOrder: p.sortOrder ?? 0,
          updatedAt: p.updatedAt ? new Date(p.updatedAt).toISOString() : new Date().toISOString(),
          barcodes: (p.barcodes || []).map((b) => ({
            id: b.id,
            code: b.code,
            unitMultiplierMilli: b.unitMultiplierMilli ?? 1000,
            priceOverride: b.priceOverride ?? null,
          })),
          batches: (p.batches || []).map((bt) => ({
            id: bt.id,
            batchNo: bt.batchNo,
            mfgDate: bt.mfgDate ? new Date(bt.mfgDate).toISOString() : null,
            expiryDate: bt.expiryDate ? new Date(bt.expiryDate).toISOString() : null,
            mrp: bt.mrp,
            qtyMilli: bt.qtyMilli ?? 0,
          })),
        };
        products.set(p.id, normalized);
        for (const b of normalized.barcodes) {
          barcodesByCode.set(b.code, { productId: p.id, barcode: b });
        }
      }
      for (const id of tombstones) {
        const existing = products.get(id);
        if (existing) existing.isActive = false;
      }
      if (Array.isArray(incomingParties)) {
        for (const pt of incomingParties) {
          parties.set(pt.id, {
            id: pt.id,
            name: pt.name,
            phone: pt.phone ?? null,
            creditLimit: pt.creditLimit ?? null,
            balance: pt.balance ?? 0,
            updatedAt: pt.updatedAt ? new Date(pt.updatedAt).toISOString() : null,
          });
        }
      }
      if (serverTime) {
        syncState.set("lastPullAt", serverTime);
      }
    },
    applyStockDelta({ items = [], serverTime }) {
      for (const item of items) {
        const prod = products.get(item.productId);
        if (prod) {
          prod.stockMilli = item.stockMilli;
          prod.updatedAt = item.updatedAt ? new Date(item.updatedAt).toISOString() : new Date().toISOString();
        }
      }
      if (serverTime) {
        syncState.set("lastStockPullAt", serverTime);
      }
    },
    getCatalog({ limit = 2000, offset = 0 } = {}) {
      return Array.from(products.values())
        .filter((p) => p.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
        .slice(offset, offset + limit);
    },
    searchProducts(query, limit = 50) {
      const q = String(query || "").trim();
      if (!q) return this.getCatalog({ limit, offset: 0 });
      const terms = expandQuery(q);
      if (!terms.length) return [];
      const scored = [];
      for (const prod of products.values()) {
        if (!prod.isActive) continue;
        const score = scoreMatch(prod, terms);
        if (score > 0) scored.push({ prod, score });
      }
      scored.sort((a, b) => b.score - a.score || a.prod.sortOrder - b.prod.sortOrder || a.prod.name.localeCompare(b.prod.name));
      return scored.slice(0, limit).map((s) => s.prod);
    },
    findByBarcode(code) {
      const clean = String(code || "").trim();
      if (!clean) return null;
      const bcHit = barcodesByCode.get(clean);
      if (bcHit) {
        const prod = products.get(bcHit.productId);
        if (prod && prod.isActive) return { product: prod, barcode: bcHit.barcode };
      }
      for (const prod of products.values()) {
        if (prod.isActive && (prod.barcode === clean || prod.itemCode === clean)) {
          return { product: prod, barcode: null };
        }
      }
      return null;
    },
    getParty(id) {
      return parties.get(id) || null;
    },
    listParties() {
      return Array.from(parties.values()).sort((a, b) => a.name.localeCompare(b.name));
    },
    getSetting(key) {
      return settings.has(key) ? settings.get(key) : null;
    },
    setSetting(key, value) {
      settings.set(key, value);
    },
    listHeldBills() {
      return Array.from(heldBills.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    saveHeldBill({ id, label = null, payload }) {
      const now = new Date().toISOString();
      const prev = heldBills.get(id);
      const record = { id, label, payload, createdAt: prev ? prev.createdAt : now, updatedAt: now };
      heldBills.set(id, record);
      return record;
    },
    deleteHeldBill(id) {
      return heldBills.delete(id);
    },
    getInvoiceBlock() {
      if (!invoiceBlock) return null;
      return {
        ...invoiceBlock,
        remaining: Math.max(0, invoiceBlock.end - invoiceBlock.next + 1),
      };
    },
    setInvoiceBlock({ terminalId, prefix, fy, start, end, next = start }) {
      invoiceBlock = {
        terminalId,
        prefix,
        fy,
        start,
        end,
        next,
        updatedAt: new Date().toISOString(),
      };
    },
    allocateOfflineInvoiceNumber() {
      if (!invoiceBlock || invoiceBlock.next > invoiceBlock.end) {
        throw new Error("Offline invoice block exhausted or not initialized");
      }
      const seq = invoiceBlock.next;
      invoiceBlock.next = seq + 1;
      invoiceBlock.updatedAt = new Date().toISOString();
      return {
        invoiceNumber: formatInvoiceNumber(invoiceBlock.prefix, invoiceBlock.fy, seq),
        seq,
        remaining: invoiceBlock.end - seq,
      };
    },
    enqueueSale({ localId, idempotencyKey, payload, deductStockItems = [] }) {
      const now = new Date().toISOString();
      seqCounter += 1;
      outbox.push({
        seq: seqCounter,
        id: localId,
        idempotencyKey,
        kind: "SALE",
        payload,
        payloadJson: JSON.stringify(payload),
        status: "PENDING",
        attempts: 0,
        nextAttemptAt: null,
        lastError: null,
        responseJson: null,
        createdAt: now,
        sentAt: null,
      });
      for (const item of deductStockItems) {
        const prod = products.get(item.productId);
        if (prod && Number.isInteger(item.qtyMilli) && item.qtyMilli > 0) {
          prod.stockMilli -= item.qtyMilli;
        }
      }
      return { localId, idempotencyKey };
    },
    enqueueCashMovement({ localId, idempotencyKey, payload }) {
      const now = new Date().toISOString();
      seqCounter += 1;
      outbox.push({
        seq: seqCounter,
        id: localId,
        idempotencyKey,
        kind: "CASH_MOVEMENT",
        payload,
        payloadJson: JSON.stringify(payload),
        status: "PENDING",
        attempts: 0,
        nextAttemptAt: null,
        lastError: null,
        responseJson: null,
        createdAt: now,
        sentAt: null,
      });
      return { localId, idempotencyKey };
    },
    listOutbox(limit = 100) {
      const order = { DEAD_LETTER: 0, PENDING: 1, SENT: 2 };
      return [...outbox]
        .sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3) || b.seq - a.seq)
        .slice(0, limit)
        .map((r) => ({
          seq: r.seq,
          id: r.id,
          idempotencyKey: r.idempotencyKey,
          kind: r.kind,
          payload: r.payload,
          status: r.status,
          attempts: r.attempts,
          nextAttemptAt: r.nextAttemptAt,
          lastError: r.lastError,
          createdAt: r.createdAt,
          sentAt: r.sentAt,
        }));
    },
    retryDeadLetter(id) {
      const entry = outbox.find((r) => r.id === id && r.status === "DEAD_LETTER");
      if (!entry) return false;
      entry.status = "PENDING";
      entry.attempts = 0;
      entry.nextAttemptAt = null;
      entry.lastError = null;
      return true;
    },
    discardDeadLetter(id) {
      const idx = outbox.findIndex((r) => r.id === id && r.status === "DEAD_LETTER");
      if (idx === -1) return false;
      outbox.splice(idx, 1);
      return true;
    },
    listPendingOutbox(nowIso, limit = 50) {
      return outbox
        .filter((r) => r.status === "PENDING" && (!r.nextAttemptAt || r.nextAttemptAt <= nowIso))
        .slice(0, limit);
    },
    markOutboxSent(id, response) {
      const entry = outbox.find((r) => r.id === id);
      if (entry) {
        entry.status = "SENT";
        entry.responseJson = JSON.stringify(response ?? null);
        entry.sentAt = new Date().toISOString();
        entry.lastError = null;
      }
    },
    markOutboxRetry(id, attempts, nextAttemptAt, lastError) {
      const entry = outbox.find((r) => r.id === id);
      if (entry) {
        entry.attempts = attempts;
        entry.nextAttemptAt = nextAttemptAt;
        entry.lastError = String(lastError || "");
      }
    },
    markOutboxDeadLetter(id, lastError) {
      const entry = outbox.find((r) => r.id === id);
      if (entry) {
        entry.status = "DEAD_LETTER";
        entry.lastError = String(lastError || "");
      }
    },
    getSyncState(key) {
      return syncState.get(key) ?? null;
    },
    setSyncState(key, value) {
      syncState.set(key, String(value));
    },
    getSyncStats() {
      const pending = outbox.filter((r) => r.status === "PENDING").length;
      const deadLetters = outbox.filter((r) => r.status === "DEAD_LETTER").length;
      const lastPullAt = syncState.get("lastPullAt") ?? null;
      const block = this.getInvoiceBlock();
      return {
        pending,
        deadLetters,
        lastPullAt,
        blockRemaining: block ? block.remaining : 0,
      };
    },
    close() {},
  };
}

module.exports = { createMemoryStore };
