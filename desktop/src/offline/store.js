const { createSqliteStore } = require("./sqliteStore");
const { createMemoryStore } = require("./memoryStore");

/**
 * Opens the local SQLite store (better-sqlite3) if native bindings are available,
 * or falls back to the in-memory store when running in environments without native builds.
 */
function createOfflineStore({ dbPath = ":memory:", forceMemory = false } = {}) {
  if (forceMemory) {
    return createMemoryStore();
  }
  try {
    return createSqliteStore(dbPath);
  } catch (err) {
    if (process.env.NODE_ENV !== "test") {
      console.warn(
        `[offline] better-sqlite3 unavailable (${err?.message || err}); using in-memory store fallback`,
      );
    }
    return createMemoryStore();
  }
}

module.exports = { createOfflineStore, createSqliteStore, createMemoryStore };
