import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(import.meta.url);
const root = path.resolve(__dirname, "../..");
const { createOfflineStore } = require(path.join(root, "desktop/src/offline/store.js"));
const { createSyncEngine } = require(path.join(root, "desktop/src/offline/syncEngine.js"));

function setup(status: number) {
  const store = createOfflineStore({ forceMemory: true });
  for (let i = 0; i < 3; i++) {
    store.enqueueSale({ localId: `l${i}`, idempotencyKey: `off-key-${i}-xxxx`, payload: { shiftId: "s", terminalId: "t" }, deductStockItems: [] });
  }
  const fetchImpl = async () => ({ ok: false, status, json: async () => ({ error: "auth problem" }) });
  const engine = createSyncEngine({
    store, fetchImpl, getConfig: () => ({ baseUrl: "http://x", terminalId: "t", terminalToken: "tok" }),
  });
  return { store, engine };
}

describe("desktop offline sync: auth failures must not drain the outbox", () => {
  // Expected (correct) behaviour: a 401/403 (token rotated, grant expired, transient auth outage) keeps
  // sales PENDING and stops the loop. Actual: every queued sale is dead-lettered one by one.
  for (const status of [401, 403]) {
    it.fails(`HTTP ${status} leaves queued sales pending`, async () => {
      const { store, engine } = setup(status);
      await engine.pushOutboxOnce();
      expect(store.getSyncStats().deadLetters).toBe(0);
    });
  }
});
