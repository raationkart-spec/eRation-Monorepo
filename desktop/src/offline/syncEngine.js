const DEFAULT_POLL_INTERVAL_MS = 60_000;
const MAX_BACKOFF_MS = 60_000;
const BASE_BACKOFF_MS = 1_000;
const BLOCK_TOP_UP_THRESHOLD = 50;
const DEFAULT_BLOCK_SIZE = 200;

function computeBackoffMs(attempts) {
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, Math.max(0, attempts)));
}

function createSyncEngine({
  store,
  fetchImpl = globalThis.fetch,
  getConfig,
  onEvent = () => {},
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  blockThreshold = BLOCK_TOP_UP_THRESHOLD,
  blockSize = DEFAULT_BLOCK_SIZE,
  nowFn = () => Date.now(),
  getCookie = null,
}) {
  let reauthRequired = false;
  const RETRYABLE_STATUSES = new Set([401, 403, 408, 423, 429]);
  const GRANT_REFRESH_INTERVAL_MS = 15 * 60_000;
  let lastGrantRefreshAt = 0;

  let online = true;
  let timer = null;
  let syncing = false;
  let pushPromise = null;
  let pushQueued = false;
  let pushIgnoreBackoff = false;

  function emit(type, detail = {}) {
    try {
      onEvent({ type, ...detail, status: getSyncStatus() });
    } catch {
      // listener errors must not break sync loop
    }
  }

  function buildHeaders(config, extra = {}) {
    const headers = { ...extra };
    if (config?.terminalToken) {
      headers["X-Terminal-Token"] = config.terminalToken;
    }
    if (config?.cookie) {
      headers.Cookie = config.cookie;
    }
    return headers;
  }

  function flagReauth(statusCode) {
    if (!reauthRequired) {
      reauthRequired = true;
      emit("reauth-required", { statusCode });
    }
  }

  async function refreshOfflineGrant({ force = false } = {}) {
    const config = getConfig();
    if (!config?.baseUrl || !config?.terminalToken) return null;
    const session = store.getSetting("offlineSession");
    if (!session?.offlineGrant) return null;
    if (!force && nowFn() - lastGrantRefreshAt < GRANT_REFRESH_INTERVAL_MS) return null;
    lastGrantRefreshAt = nowFn();
    try {
      const cookie = config.cookie || (typeof getCookie === "function" ? await getCookie() : null);
      const terminalId = session.terminal?.id || config.terminalId;
      const shiftId = session.shift?.id;
      if (!terminalId || !shiftId) return null;
      const url = new URL("/api/admin/pos/shifts/grant/refresh", config.baseUrl);
      const res = await fetchImpl(url.toString(), {
        method: "POST",
        headers: buildHeaders({ ...config, cookie }, { "Content-Type": "application/json" }),
        body: JSON.stringify({ terminalId, shiftId }),
      });
      if (res.status === 401 || res.status === 403) {
        flagReauth(res.status);
        return null;
      }
      // 404 (endpoint not deployed yet) or any other failure: keep the current grant.
      if (!res.ok) return null;
      const data = await res.json();
      if (!data?.offlineGrant) return null;
      const expiresAt = data.expiresAt
        ?? (typeof data.expiresInMs === "number" ? new Date(nowFn() + data.expiresInMs).toISOString() : null);
      store.setSetting("offlineSession", { ...session, offlineGrant: data.offlineGrant, grantExpiresAt: expiresAt });
      emit("grant-refreshed", { expiresAt });
      return data;
    } catch {
      return null;
    }
  }

  async function pullCatalog() {
    const config = getConfig();
    if (!config?.baseUrl || !config?.terminalToken) return null;

    let since = store.getSyncState("lastPullAt");
    let cursor = null;
    let latestServerTime = null;
    let totalProducts = 0;
    let totalTombstones = 0;

    do {
      const url = new URL("/api/admin/pos/catalog", config.baseUrl);
      url.searchParams.set("includeParties", "1");
      if (since) url.searchParams.set("since", since);
      if (cursor) url.searchParams.set("cursor", cursor);

      const res = await fetchImpl(url.toString(), {
        method: "GET",
        headers: buildHeaders(config),
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) flagReauth(res.status);
        throw new Error(`Catalog pull failed with HTTP ${res.status}`);
      }
      const data = await res.json();
      if (!latestServerTime && data.serverTime) {
        latestServerTime = data.serverTime;
      }
      const products = Array.isArray(data.products) ? data.products : [];
      const tombstones = Array.isArray(data.tombstones) ? data.tombstones : [];
      store.applyCatalogDelta({
        products,
        tombstones,
        parties: Array.isArray(data.parties) ? data.parties : undefined,
        serverTime: data.nextCursor ? null : latestServerTime || data.serverTime,
      });
      totalProducts += products.length;
      totalTombstones += tombstones.length;
      cursor = data.nextCursor || null;
    } while (cursor);

    online = true;
    emit("catalog-updated", { count: totalProducts, tombstones: totalTombstones });
    return { products: totalProducts, tombstones: totalTombstones };
  }

  async function ensureInvoiceBlock() {
    const config = getConfig();
    if (!config?.baseUrl || !config?.terminalId || !config?.terminalToken) return null;

    const current = store.getInvoiceBlock();
    if (current && current.remaining >= blockThreshold) {
      return current;
    }

    const url = new URL(`/api/admin/pos/terminals/${encodeURIComponent(config.terminalId)}/invoice-block`, config.baseUrl);
    const res = await fetchImpl(url.toString(), {
      method: "POST",
      headers: buildHeaders(config, { "Content-Type": "application/json" }),
      body: JSON.stringify({ size: blockSize }),
    });
    if (!res.ok) {
      throw new Error(`Invoice block reservation failed with HTTP ${res.status}`);
    }
    const block = await res.json();
    store.setInvoiceBlock({
      terminalId: block.terminalId || config.terminalId,
      prefix: block.prefix,
      fy: block.fy,
      start: block.start,
      end: block.end,
      next: block.next ?? block.start,
    });
    online = true;
    emit("block-reserved", { block });
    return store.getInvoiceBlock();
  }

  async function pushOutboxOnce({ ignoreBackoff = false } = {}) {
    if (pushPromise) {
      pushQueued = true;
      if (ignoreBackoff) pushIgnoreBackoff = true;
      await pushPromise;
      if (pushPromise) return pushPromise;
      if (!pushQueued) return { sent: 0, deadLettered: 0, retried: 0 };
      pushQueued = false;
      ignoreBackoff = pushIgnoreBackoff;
      pushIgnoreBackoff = false;
    }
    pushPromise = runPushOutboxOnce({ ignoreBackoff });
    try {
      return await pushPromise;
    } finally {
      pushPromise = null;
    }
  }

  async function runPushOutboxOnce({ ignoreBackoff = false } = {}) {
    const config = getConfig();
    if (!config?.baseUrl) return { sent: 0, deadLettered: 0, retried: 0 };

    const nowMs = ignoreBackoff ? nowFn() + MAX_BACKOFF_MS * 2 : nowFn();
    const pending = store.listPendingOutbox(new Date(nowMs).toISOString(), 100);
    let sent = 0;
    let deadLettered = 0;
    let retried = 0;

    for (const entry of pending) {
      const endpointPath =
        entry.kind === "CASH_MOVEMENT" ? "/api/admin/pos/cash-movements" : "/api/admin/pos/sales";
      const url = new URL(endpointPath, config.baseUrl);
      let res;
      try {
        res = await fetchImpl(url.toString(), {
          method: "POST",
          headers: buildHeaders(config, {
            "Content-Type": "application/json",
            "Idempotency-Key": entry.idempotencyKey,
          }),
          body: entry.payloadJson,
        });
      } catch (networkErr) {
        online = false;
        const backoff = computeBackoffMs(entry.attempts);
        const nextAttempt = new Date(nowFn() + backoff).toISOString();
        store.markOutboxRetry(entry.id, entry.attempts + 1, nextAttempt, networkErr?.message || "Network error");
        retried += 1;
        emit("sync-error", { localId: entry.id, error: networkErr?.message || "Network error" });
        break;
      }

      if (res.ok) {
        online = true;
        reauthRequired = false;
        let body = null;
        try {
          body = await res.json();
        } catch {
          body = { ok: true };
        }
        // Crash-safe: marked SENT only after 2xx response is received
        store.markOutboxSent(entry.id, body);
        sent += 1;
        if (entry.kind === "CASH_MOVEMENT") {
          emit("cash-movement-synced", { localId: entry.id, movementId: body?.id });
        } else {
          emit("sale-synced", { localId: entry.id, invoiceNumber: body?.invoiceNumber });
        }
        continue;
      }

      let errorMsg = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        if (errJson?.error) errorMsg = errJson.error;
      } catch {
        // ignore JSON parse errors on error response
      }

      if (res.status === 409) {
        online = true;
        store.markOutboxDeadLetter(entry.id, errorMsg);
        deadLettered += 1;
        emit("dead-letter", { localId: entry.id, error: errorMsg });
        continue;
      }

      // Auth errors: stop the loop, keep everything pending, ask the cashier to log in again.
      if (res.status === 401 || res.status === 403) {
        online = true;
        store.markOutboxRetry(entry.id, entry.attempts + 1, new Date(nowFn() + MAX_BACKOFF_MS).toISOString(), errorMsg);
        retried += 1;
        flagReauth(res.status);
        emit("sync-error", { localId: entry.id, statusCode: res.status, error: errorMsg });
        break;
      }

      // 5xx or transient error: leave pending with exponential backoff and preserve FIFO
      if (res.status >= 500 || RETRYABLE_STATUSES.has(res.status)) {
        online = res.status !== 502 && res.status !== 503 && res.status !== 504;
        const backoff = computeBackoffMs(entry.attempts);
        const nextAttempt = new Date(nowFn() + backoff).toISOString();
        store.markOutboxRetry(entry.id, entry.attempts + 1, nextAttempt, errorMsg);
        retried += 1;
        emit("sync-error", { localId: entry.id, statusCode: res.status, error: errorMsg });
        break;
      }

      // Other 4xx errors (e.g. 400 validation) -> dead letter so FIFO queue isn't permanently wedged
      online = true;
      store.markOutboxDeadLetter(entry.id, errorMsg);
      deadLettered += 1;
      emit("dead-letter", { localId: entry.id, error: errorMsg });
    }

    return { sent, deadLettered, retried };
  }

  async function syncTick(opts = {}) {
    if (syncing) return getSyncStatus();
    syncing = true;
    try {
      await pushOutboxOnce(opts);
      await refreshOfflineGrant({ force: Boolean(opts.ignoreBackoff) });
      try {
        await ensureInvoiceBlock();
      } catch (err) {
        if (!online) throw err;
        emit("sync-error", { error: err?.message || "Block check failed" });
      }
      try {
        await pullCatalog();
      } catch (err) {
        online = false;
        emit("sync-error", { error: err?.message || "Catalog pull failed" });
      }
    } finally {
      syncing = false;
      emit("sync-status");
    }
    return getSyncStatus();
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      void syncTick();
    }, pollIntervalMs);
    if (typeof timer.unref === "function") timer.unref();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function notifyOnline() {
    online = true;
    return syncTick({ ignoreBackoff: true });
  }

  function getSyncStatus() {
    const stats = store.getSyncStats();
    return {
      online,
      pending: stats.pending,
      deadLetters: stats.deadLetters,
      reauthRequired,
      lastPullAt: stats.lastPullAt,
    };
  }

  return {
    pullCatalog,
    ensureInvoiceBlock,
    refreshOfflineGrant,
    pushOutboxOnce,
    syncTick,
    start,
    stop,
    notifyOnline,
    getSyncStatus,
    computeBackoffMs,
  };
}

module.exports = {
  createSyncEngine,
  computeBackoffMs,
  DEFAULT_POLL_INTERVAL_MS,
  MAX_BACKOFF_MS,
  BLOCK_TOP_UP_THRESHOLD,
};
