const { expandQuery, scoreMatch } = require("./synonyms");

function formatInvoiceNumber(prefix, fy, seq) {
  return `${prefix}/${fy}/${String(seq).padStart(6, "0")}`;
}

function createSqliteStore(dbPath = ":memory:") {
  const Database = require("better-sqlite3");
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT,
      brand TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      price INTEGER NOT NULL,
      mrp INTEGER NOT NULL,
      wholesale_price INTEGER,
      wholesale_min_qty_milli INTEGER,
      stock_milli INTEGER NOT NULL DEFAULT 0,
      qty_step_milli INTEGER NOT NULL DEFAULT 1000,
      uom TEXT NOT NULL DEFAULT 'PCS',
      is_loose INTEGER NOT NULL DEFAULT 0,
      track_batch INTEGER NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT 'pc',
      emoji TEXT,
      image_url TEXT,
      barcode TEXT,
      item_code TEXT,
      barcode_symbology TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      category_slug TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_products_active_sort ON products(is_active, sort_order, name);
    CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
    CREATE INDEX IF NOT EXISTS idx_products_item_code ON products(item_code);

    CREATE TABLE IF NOT EXISTS barcodes (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      unit_multiplier_milli INTEGER NOT NULL DEFAULT 1000,
      price_override INTEGER,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_barcodes_product ON barcodes(product_id);

    CREATE TABLE IF NOT EXISTS batches (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      batch_no TEXT NOT NULL,
      mfg_date TEXT,
      expiry_date TEXT,
      mrp INTEGER NOT NULL,
      qty_milli INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_batches_product ON batches(product_id, expiry_date);

    CREATE TABLE IF NOT EXISTS parties (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      credit_limit INTEGER,
      balance INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS held_bills (
      id TEXT PRIMARY KEY,
      label TEXT,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outbox (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      idempotency_key TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL DEFAULT 'SALE',
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT,
      last_error TEXT,
      response_json TEXT,
      created_at TEXT NOT NULL,
      sent_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_outbox_status_seq ON outbox(status, seq);

    CREATE TABLE IF NOT EXISTS invoice_block (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      terminal_id TEXT NOT NULL,
      prefix TEXT NOT NULL,
      fy TEXT NOT NULL,
      start_num INTEGER NOT NULL,
      end_num INTEGER NOT NULL,
      next_num INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  function mapProductRow(row, barcodes = [], batches = []) {
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      brand: row.brand,
      tags: JSON.parse(row.tags_json || "[]"),
      price: row.price,
      mrp: row.mrp,
      wholesalePrice: row.wholesale_price,
      wholesaleMinQtyMilli: row.wholesale_min_qty_milli,
      stockMilli: row.stock_milli,
      qtyStepMilli: row.qty_step_milli,
      uom: row.uom,
      isLoose: Boolean(row.is_loose),
      trackBatch: Boolean(row.track_batch),
      unit: row.unit,
      emoji: row.emoji,
      imageUrl: row.image_url,
      barcode: row.barcode,
      itemCode: row.item_code,
      barcodeSymbology: row.barcode_symbology,
      isActive: Boolean(row.is_active),
      categorySlug: row.category_slug,
      sortOrder: row.sort_order,
      updatedAt: row.updated_at,
      barcodes,
      batches,
    };
  }

  function hydrateProducts(rows) {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const placeholders = ids.map(() => "?").join(",");
    const barcodeRows = db
      .prepare(`SELECT id, product_id, code, unit_multiplier_milli, price_override FROM barcodes WHERE product_id IN (${placeholders})`)
      .all(...ids);
    const batchRows = db
      .prepare(`SELECT id, product_id, batch_no, mfg_date, expiry_date, mrp, qty_milli FROM batches WHERE product_id IN (${placeholders}) ORDER BY expiry_date ASC, id ASC`)
      .all(...ids);

    const barcodesByProduct = new Map();
    for (const b of barcodeRows) {
      if (!barcodesByProduct.has(b.product_id)) barcodesByProduct.set(b.product_id, []);
      barcodesByProduct.get(b.product_id).push({
        id: b.id,
        code: b.code,
        unitMultiplierMilli: b.unit_multiplier_milli,
        priceOverride: b.price_override,
      });
    }

    const batchesByProduct = new Map();
    for (const bt of batchRows) {
      if (!batchesByProduct.has(bt.product_id)) batchesByProduct.set(bt.product_id, []);
      batchesByProduct.get(bt.product_id).push({
        id: bt.id,
        batchNo: bt.batch_no,
        mfgDate: bt.mfg_date,
        expiryDate: bt.expiry_date,
        mrp: bt.mrp,
        qtyMilli: bt.qty_milli,
      });
    }

    return rows.map((r) =>
      mapProductRow(r, barcodesByProduct.get(r.id) || [], batchesByProduct.get(r.id) || []),
    );
  }

  const upsertProductStmt = db.prepare(`
    INSERT INTO products (
      id, name, slug, brand, tags_json, price, mrp, wholesale_price, wholesale_min_qty_milli,
      stock_milli, qty_step_milli, uom, is_loose, track_batch, unit, emoji, image_url,
      barcode, item_code, barcode_symbology, is_active, category_slug, sort_order, updated_at
    ) VALUES (
      @id, @name, @slug, @brand, @tags_json, @price, @mrp, @wholesale_price, @wholesale_min_qty_milli,
      @stock_milli, @qty_step_milli, @uom, @is_loose, @track_batch, @unit, @emoji, @image_url,
      @barcode, @item_code, @barcode_symbology, @is_active, @category_slug, @sort_order, @updated_at
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      slug = excluded.slug,
      brand = excluded.brand,
      tags_json = excluded.tags_json,
      price = excluded.price,
      mrp = excluded.mrp,
      wholesale_price = excluded.wholesale_price,
      wholesale_min_qty_milli = excluded.wholesale_min_qty_milli,
      stock_milli = excluded.stock_milli,
      qty_step_milli = excluded.qty_step_milli,
      uom = excluded.uom,
      is_loose = excluded.is_loose,
      track_batch = excluded.track_batch,
      unit = excluded.unit,
      emoji = excluded.emoji,
      image_url = excluded.image_url,
      barcode = excluded.barcode,
      item_code = excluded.item_code,
      barcode_symbology = excluded.barcode_symbology,
      is_active = excluded.is_active,
      category_slug = excluded.category_slug,
      sort_order = excluded.sort_order,
      updated_at = excluded.updated_at
  `);

  const deleteBarcodesForProduct = db.prepare(`DELETE FROM barcodes WHERE product_id = ?`);
  const insertBarcodeStmt = db.prepare(`
    INSERT OR REPLACE INTO barcodes (id, product_id, code, unit_multiplier_milli, price_override)
    VALUES (@id, @product_id, @code, @unit_multiplier_milli, @price_override)
  `);
  const deleteBatchesForProduct = db.prepare(`DELETE FROM batches WHERE product_id = ?`);
  const insertBatchStmt = db.prepare(`
    INSERT OR REPLACE INTO batches (id, product_id, batch_no, mfg_date, expiry_date, mrp, qty_milli)
    VALUES (@id, @product_id, @batch_no, @mfg_date, @expiry_date, @mrp, @qty_milli)
  `);
  const deactivateProductStmt = db.prepare(`UPDATE products SET is_active = 0 WHERE id = ?`);
  const upsertPartyStmt = db.prepare(`
    INSERT INTO parties (id, name, phone, credit_limit, balance, updated_at)
    VALUES (@id, @name, @phone, @credit_limit, @balance, @updated_at)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      phone = excluded.phone,
      credit_limit = excluded.credit_limit,
      balance = excluded.balance,
      updated_at = excluded.updated_at
  `);
  const setSyncStateStmt = db.prepare(`
    INSERT INTO sync_state (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);

  const applyCatalogDeltaTx = db.transaction(({ products = [], tombstones = [], parties, serverTime }) => {
    for (const p of products) {
      upsertProductStmt.run({
        id: p.id,
        name: p.name,
        slug: p.slug ?? null,
        brand: p.brand ?? null,
        tags_json: JSON.stringify(Array.isArray(p.tags) ? p.tags : []),
        price: p.price,
        mrp: p.mrp,
        wholesale_price: p.wholesalePrice ?? null,
        wholesale_min_qty_milli: p.wholesaleMinQtyMilli ?? null,
        stock_milli: p.stockMilli ?? 0,
        qty_step_milli: p.qtyStepMilli ?? 1000,
        uom: p.uom ?? "PCS",
        is_loose: p.isLoose ? 1 : 0,
        track_batch: p.trackBatch ? 1 : 0,
        unit: p.unit ?? "pc",
        emoji: p.emoji ?? null,
        image_url: p.imageUrl ?? null,
        barcode: p.barcode ?? null,
        item_code: p.itemCode ?? null,
        barcode_symbology: p.barcodeSymbology ?? null,
        is_active: p.isActive === false ? 0 : 1,
        category_slug: p.categorySlug ?? null,
        sort_order: p.sortOrder ?? 0,
        updated_at: p.updatedAt ? new Date(p.updatedAt).toISOString() : new Date().toISOString(),
      });
      deleteBarcodesForProduct.run(p.id);
      for (const b of p.barcodes || []) {
        insertBarcodeStmt.run({
          id: b.id,
          product_id: p.id,
          code: b.code,
          unit_multiplier_milli: b.unitMultiplierMilli ?? 1000,
          price_override: b.priceOverride ?? null,
        });
      }
      deleteBatchesForProduct.run(p.id);
      for (const bt of p.batches || []) {
        insertBatchStmt.run({
          id: bt.id,
          product_id: p.id,
          batch_no: bt.batchNo,
          mfg_date: bt.mfgDate ? new Date(bt.mfgDate).toISOString() : null,
          expiry_date: bt.expiryDate ? new Date(bt.expiryDate).toISOString() : null,
          mrp: bt.mrp,
          qty_milli: bt.qtyMilli ?? 0,
        });
      }
    }
    for (const id of tombstones) {
      deactivateProductStmt.run(id);
    }
    if (Array.isArray(parties)) {
      for (const pt of parties) {
        upsertPartyStmt.run({
          id: pt.id,
          name: pt.name,
          phone: pt.phone ?? null,
          credit_limit: pt.creditLimit ?? null,
          balance: pt.balance ?? 0,
          updated_at: pt.updatedAt ? new Date(pt.updatedAt).toISOString() : null,
        });
      }
    }
    if (serverTime) {
      setSyncStateStmt.run("lastPullAt", serverTime);
    }
  });

  const applyStockDeltaTx = db.transaction(({ items = [], serverTime }) => {
    const stmt = db.prepare(`UPDATE products SET stock_milli = ?, updated_at = ? WHERE id = ?`);
    for (const item of items) {
      stmt.run(item.stockMilli, item.updatedAt ? new Date(item.updatedAt).toISOString() : new Date().toISOString(), item.productId);
    }
    if (serverTime) {
      setSyncStateStmt.run("lastStockPullAt", serverTime);
    }
  });

  const allocateInvoiceTx = db.transaction(() => {
    const row = db.prepare(`SELECT * FROM invoice_block WHERE id = 1`).get();
    if (!row || row.next_num > row.end_num) {
      throw new Error("Offline invoice block exhausted or not initialized");
    }
    const seq = row.next_num;
    db.prepare(`UPDATE invoice_block SET next_num = ?, updated_at = ? WHERE id = 1`).run(
      seq + 1,
      new Date().toISOString(),
    );
    return {
      invoiceNumber: formatInvoiceNumber(row.prefix, row.fy, seq),
      seq,
      remaining: row.end_num - seq,
    };
  });

  const enqueueSaleTx = db.transaction(({ localId, idempotencyKey, payload, deductStockItems = [] }) => {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO outbox (id, idempotency_key, kind, payload_json, status, attempts, created_at)
      VALUES (?, ?, 'SALE', ?, 'PENDING', 0, ?)
    `).run(localId, idempotencyKey, JSON.stringify(payload), now);

    const decStmt = db.prepare(`UPDATE products SET stock_milli = stock_milli - ? WHERE id = ?`);
    for (const item of deductStockItems) {
      if (item.productId && Number.isInteger(item.qtyMilli) && item.qtyMilli > 0) {
        decStmt.run(item.qtyMilli, item.productId);
      }
    }
    return { localId, idempotencyKey };
  });

  return {
    kind: "sqlite",
    applyCatalogDelta(delta) {
      applyCatalogDeltaTx(delta);
    },
    applyStockDelta(delta) {
      applyStockDeltaTx(delta);
    },
    getCatalog({ limit = 2000, offset = 0 } = {}) {
      const rows = db
        .prepare(`SELECT * FROM products WHERE is_active = 1 ORDER BY sort_order ASC, name ASC LIMIT ? OFFSET ?`)
        .all(limit, offset);
      return hydrateProducts(rows);
    },
    searchProducts(query, limit = 50) {
      const q = String(query || "").trim();
      if (!q) {
        return this.getCatalog({ limit, offset: 0 });
      }
      const terms = expandQuery(q);
      if (!terms.length) return [];

      const likeClauses = [];
      const params = [];
      for (const term of terms.slice(0, 12)) {
        const pattern = `%${term}%`;
        likeClauses.push(`(LOWER(name) LIKE ? OR LOWER(COALESCE(brand,'')) LIKE ? OR LOWER(tags_json) LIKE ? OR LOWER(COALESCE(item_code,'')) LIKE ? OR LOWER(COALESCE(barcode,'')) LIKE ?)`);
        params.push(pattern, pattern, pattern, pattern, pattern);
      }
      const rows = db
        .prepare(`SELECT * FROM products WHERE is_active = 1 AND (${likeClauses.join(" OR ")}) LIMIT 300`)
        .all(...params);
      const hydrated = hydrateProducts(rows);
      const scored = [];
      for (const prod of hydrated) {
        const score = scoreMatch(prod, terms);
        if (score > 0) scored.push({ prod, score });
      }
      scored.sort((a, b) => b.score - a.score || a.prod.sortOrder - b.prod.sortOrder || a.prod.name.localeCompare(b.prod.name));
      return scored.slice(0, limit).map((s) => s.prod);
    },
    findByBarcode(code) {
      const clean = String(code || "").trim();
      if (!clean) return null;
      const bc = db.prepare(`SELECT * FROM barcodes WHERE code = ?`).get(clean);
      if (bc) {
        const row = db.prepare(`SELECT * FROM products WHERE id = ? AND is_active = 1`).get(bc.product_id);
        if (!row) return null;
        return {
          product: hydrateProducts([row])[0],
          barcode: {
            id: bc.id,
            code: bc.code,
            unitMultiplierMilli: bc.unit_multiplier_milli,
            priceOverride: bc.price_override,
          },
        };
      }
      const row = db
        .prepare(`SELECT * FROM products WHERE is_active = 1 AND (barcode = ? OR item_code = ?) LIMIT 1`)
        .get(clean, clean);
      if (!row) return null;
      return { product: hydrateProducts([row])[0], barcode: null };
    },
    getParty(id) {
      return db.prepare(`SELECT id, name, phone, credit_limit AS creditLimit, balance, updated_at AS updatedAt FROM parties WHERE id = ?`).get(id) || null;
    },
    listParties() {
      return db.prepare(`SELECT id, name, phone, credit_limit AS creditLimit, balance, updated_at AS updatedAt FROM parties ORDER BY name ASC`).all();
    },
    getSetting(key) {
      const row = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key);
      return row ? JSON.parse(row.value) : null;
    },
    setSetting(key, value) {
      db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(
        key,
        JSON.stringify(value),
      );
    },
    listHeldBills() {
      return db
        .prepare(`SELECT id, label, payload_json, created_at, updated_at FROM held_bills ORDER BY updated_at DESC`)
        .all()
        .map((r) => ({
          id: r.id,
          label: r.label,
          payload: JSON.parse(r.payload_json),
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        }));
    },
    saveHeldBill({ id, label = null, payload }) {
      const now = new Date().toISOString();
      const existing = db.prepare(`SELECT created_at FROM held_bills WHERE id = ?`).get(id);
      const createdAt = existing ? existing.created_at : now;
      db.prepare(`
        INSERT INTO held_bills (id, label, payload_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET label = excluded.label, payload_json = excluded.payload_json, updated_at = excluded.updated_at
      `).run(id, label, JSON.stringify(payload), createdAt, now);
      return { id, label, payload, createdAt, updatedAt: now };
    },
    deleteHeldBill(id) {
      const info = db.prepare(`DELETE FROM held_bills WHERE id = ?`).run(id);
      return info.changes > 0;
    },
    getInvoiceBlock() {
      const row = db.prepare(`SELECT * FROM invoice_block WHERE id = 1`).get();
      if (!row) return null;
      return {
        terminalId: row.terminal_id,
        prefix: row.prefix,
        fy: row.fy,
        start: row.start_num,
        end: row.end_num,
        next: row.next_num,
        remaining: Math.max(0, row.end_num - row.next_num + 1),
        updatedAt: row.updated_at,
      };
    },
    setInvoiceBlock({ terminalId, prefix, fy, start, end, next = start }) {
      db.prepare(`
        INSERT INTO invoice_block (id, terminal_id, prefix, fy, start_num, end_num, next_num, updated_at)
        VALUES (1, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          terminal_id = excluded.terminal_id,
          prefix = excluded.prefix,
          fy = excluded.fy,
          start_num = excluded.start_num,
          end_num = excluded.end_num,
          next_num = excluded.next_num,
          updated_at = excluded.updated_at
      `).run(terminalId, prefix, fy, start, end, next, new Date().toISOString());
    },
    allocateOfflineInvoiceNumber() {
      return allocateInvoiceTx();
    },
    enqueueSale(input) {
      return enqueueSaleTx(input);
    },
    enqueueCashMovement({ localId, idempotencyKey, payload }) {
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO outbox (id, idempotency_key, kind, payload_json, status, created_at)
        VALUES (?, ?, 'CASH_MOVEMENT', ?, 'PENDING', ?)
      `).run(localId, idempotencyKey, JSON.stringify(payload), now);
      return { localId, idempotencyKey };
    },
    listOutbox(limit = 100) {
      return db
        .prepare(`
          SELECT * FROM outbox
          ORDER BY CASE status WHEN 'DEAD_LETTER' THEN 0 WHEN 'PENDING' THEN 1 ELSE 2 END, seq DESC
          LIMIT ?
        `)
        .all(limit)
        .map((r) => ({
          seq: r.seq,
          id: r.id,
          idempotencyKey: r.idempotency_key,
          kind: r.kind,
          payload: JSON.parse(r.payload_json),
          status: r.status,
          attempts: r.attempts,
          nextAttemptAt: r.next_attempt_at,
          lastError: r.last_error,
          createdAt: r.created_at,
          sentAt: r.sent_at,
        }));
    },
    retryDeadLetter(id) {
      const info = db.prepare(`
        UPDATE outbox
        SET status = 'PENDING', attempts = 0, next_attempt_at = NULL, last_error = NULL
        WHERE id = ? AND status = 'DEAD_LETTER'
      `).run(id);
      return info.changes > 0;
    },
    discardDeadLetter(id) {
      const info = db.prepare(`DELETE FROM outbox WHERE id = ? AND status = 'DEAD_LETTER'`).run(id);
      return info.changes > 0;
    },
    listPendingOutbox(nowIso, limit = 50) {
      return db
        .prepare(`
          SELECT * FROM outbox
          WHERE status = 'PENDING' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
          ORDER BY seq ASC
          LIMIT ?
        `)
        .all(nowIso, limit)
        .map((r) => ({
          seq: r.seq,
          id: r.id,
          idempotencyKey: r.idempotency_key,
          kind: r.kind,
          payload: JSON.parse(r.payload_json),
          payloadJson: r.payload_json,
          status: r.status,
          attempts: r.attempts,
          nextAttemptAt: r.next_attempt_at,
          lastError: r.last_error,
          createdAt: r.created_at,
        }));
    },
    markOutboxSent(id, response) {
      db.prepare(`
        UPDATE outbox SET status = 'SENT', response_json = ?, sent_at = ?, last_error = NULL WHERE id = ?
      `).run(JSON.stringify(response ?? null), new Date().toISOString(), id);
    },
    markOutboxRetry(id, attempts, nextAttemptAt, lastError) {
      db.prepare(`
        UPDATE outbox SET attempts = ?, next_attempt_at = ?, last_error = ? WHERE id = ?
      `).run(attempts, nextAttemptAt, String(lastError || ""), id);
    },
    markOutboxDeadLetter(id, lastError) {
      db.prepare(`
        UPDATE outbox SET status = 'DEAD_LETTER', last_error = ? WHERE id = ?
      `).run(String(lastError || ""), id);
    },
    getSyncState(key) {
      const row = db.prepare(`SELECT value FROM sync_state WHERE key = ?`).get(key);
      return row ? row.value : null;
    },
    setSyncState(key, value) {
      setSyncStateStmt.run(key, String(value));
    },
    getSyncStats() {
      const pending = db.prepare(`SELECT COUNT(*) AS c FROM outbox WHERE status = 'PENDING'`).get().c;
      const deadLetters = db.prepare(`SELECT COUNT(*) AS c FROM outbox WHERE status = 'DEAD_LETTER'`).get().c;
      const lastPullAt = this.getSyncState("lastPullAt");
      const block = this.getInvoiceBlock();
      return {
        pending,
        deadLetters,
        lastPullAt,
        blockRemaining: block ? block.remaining : 0,
      };
    },
    close() {
      db.close();
    },
  };
}

module.exports = { createSqliteStore, formatInvoiceNumber };
