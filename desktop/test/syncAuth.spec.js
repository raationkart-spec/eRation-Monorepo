const assert = require("node:assert/strict");
const { createOfflineStore } = require("../src/offline/store");
const { createSyncEngine } = require("../src/offline/syncEngine");

function setup(fetchImpl, events = []) {
  const store = createOfflineStore({ forceMemory: true });
  for (let i = 0; i < 3; i++) {
    store.enqueueSale({ localId: `l${i}`, idempotencyKey: `off-key-${i}-xxxx`, payload: { shiftId: "s", terminalId: "t" }, deductStockItems: [] });
  }
  const engine = createSyncEngine({
    store, fetchImpl, onEvent: (e) => events.push(e),
    getConfig: () => ({ baseUrl: "http://x", terminalId: "t", terminalToken: "tok" }),
  });
  return { store, engine };
}

async function main() {
  for (const status of [401, 403, 408, 423, 429]) {
    const events = [];
    let calls = 0;
    const { store, engine } = setup(async () => { calls++; return { ok: false, status, json: async () => ({ error: "x" }) }; }, events);
    await engine.pushOutboxOnce();
    assert.equal(store.getSyncStats().deadLetters, 0, `HTTP ${status} must not dead-letter`);
    assert.equal(calls, 1, `HTTP ${status} must stop the push loop`);
    assert.equal(store.getSyncStats().pending, 3);
    const reauth = events.some((e) => e.type === "reauth-required");
    assert.equal(reauth, status === 401 || status === 403, `reauth event for ${status}`);
    if (reauth) assert.equal(engine.getSyncStatus().reauthRequired, true);
  }

  // 400 validation still dead-letters
  {
    const { store, engine } = setup(async () => ({ ok: false, status: 400, json: async () => ({ error: "bad" }) }));
    await engine.pushOutboxOnce();
    assert.equal(store.getSyncStats().deadLetters, 3);
  }

  // reauth flag clears after a successful push
  {
    let status = 401;
    const { engine } = setup(async () => status === 200
      ? { ok: true, status: 200, json: async () => ({ invoiceNumber: "I1" }) }
      : { ok: false, status, json: async () => ({}) });
    await engine.pushOutboxOnce();
    assert.equal(engine.getSyncStatus().reauthRequired, true);
    status = 200;
    await engine.pushOutboxOnce({ ignoreBackoff: true });
    assert.equal(engine.getSyncStatus().reauthRequired, false);
  }

  // grant refresh: success, 404 tolerated, 401 flags reauth
  for (const mode of ["ok", "404", "401"]) {
    const store = createOfflineStore({ forceMemory: true });
    store.setSetting("offlineSession", { cashier: { id: "c" }, terminal: { id: "t1" }, shift: { id: "s1" }, offlineGrant: "old" });
    const seen = [];
    const engine = createSyncEngine({
      store,
      onEvent: (e) => seen.push(e),
      getConfig: () => ({ baseUrl: "http://x", terminalId: "t", terminalToken: "tok" }),
      getCookie: async () => "sess=1",
      fetchImpl: async (url, init) => {
        assert.ok(url.endsWith("/api/admin/pos/shifts/grant/refresh"));
        assert.equal(init.headers.Cookie, "sess=1");
        if (mode === "ok") return { ok: true, status: 200, json: async () => ({ offlineGrant: "new", expiresInMs: 86400000 }) };
        return { ok: false, status: Number(mode), json: async () => ({}) };
      },
    });
    await engine.refreshOfflineGrant({ force: true });
    assert.equal(store.getSetting("offlineSession").offlineGrant, mode === "ok" ? "new" : "old");
    assert.equal(seen.some((e) => e.type === "reauth-required"), mode === "401");
  }
  console.log("Desktop sync auth tests passed.");
}
main().catch((e) => { console.error(e); process.exit(1); });
