const { contextBridge, ipcRenderer } = require("electron");

/**
 * Secure Preload Script
 * Strictly exposes whitelisted POS printer and workstation settings APIs without leaking Node.js primitives.
 */
contextBridge.exposeInMainWorld("quickcartDesktop", {
  isElectron: true,

  /**
   * Retrieves available printers from the host operating system.
   */
  getPrinters: () => ipcRenderer.invoke("pos:get-printers"),

  /**
   * Silently prints an 80mm/58mm thermal receipt via the serialized FIFO print queue.
   */
  printReceipt: (receiptData, printerName) =>
    ipcRenderer.invoke("pos:print-receipt", receiptData, printerName),

  /**
   * Silently prints an 80mm/58mm online app order packing slip (Accept & Print).
   */
  printOrderSlip: (orderData, printerName) =>
    ipcRenderer.invoke("pos:print-order-slip", orderData, printerName),

  /**
   * Returns current FIFO print queue status and any failed jobs awaiting retry.
   */
  getPrintQueueStatus: () => ipcRenderer.invoke("pos:get-print-queue-status"),

  /**
   * Retries any failed print jobs (e.g. after refilling thermal paper roll).
   */
  retryFailedPrints: () => ipcRenderer.invoke("pos:retry-failed-prints"),

  /**
   * Clears failed print jobs history.
   */
  clearFailedPrints: () => ipcRenderer.invoke("pos:clear-failed-prints"),

  /**
   * Sends a test alignment print to the configured printer.
   */
  testPrint: (printerName) => ipcRenderer.invoke("pos:test-print", printerName),

  /**
   * Opens the RJ11 cash drawer connected to the configured thermal printer.
   */
  openDrawer: (printerName) => ipcRenderer.invoke("pos:open-drawer", printerName),

  /**
   * Prints barcode labels via TSPL/ZPL RAW spooler to the configured label printer.
   */
  printLabels: (payload, printerName) =>
    ipcRenderer.invoke("pos:print-labels", payload, printerName),

  /**
   * Reads persistent desktop POS workstation settings (printer name, paper width, terminal ID).
   */
  getSettings: () => ipcRenderer.invoke("pos:get-settings"),

  /**
   * Writes persistent desktop POS workstation settings.
   */
  setSettings: (settings) => ipcRenderer.invoke("pos:set-settings", settings),

  /**
   * Returns current desktop application version.
   */
  getVersion: () => ipcRenderer.invoke("pos:get-version"),

  /**
   * Returns current Electron auto-updater status (`idle | available | downloaded | error`).
   */
  getUpdateStatus: () => ipcRenderer.invoke("pos:get-update-status"),

  /**
   * Restarts and installs a downloaded desktop update (blocked if USB print queue is busy).
   */
  installUpdateNow: () => ipcRenderer.invoke("pos:install-update-now"),

  /**
   * Opens the customer-facing display window on a secondary monitor when available.
   */
  openCustomerDisplay: () => ipcRenderer.invoke("pos:open-customer-display"),

  /**
   * Local-first offline POS SQLite engine & outbox sync API.
   */
  offline: {
    getCatalog: () => ipcRenderer.invoke("pos:offline:get-catalog"),
    searchProducts: (q) => ipcRenderer.invoke("pos:offline:search-products", q),
    findByBarcode: (code) => ipcRenderer.invoke("pos:offline:find-by-barcode", code),
    queueSale: (payload) => ipcRenderer.invoke("pos:offline:queue-sale", payload),
    queueCashMovement: (payload) => ipcRenderer.invoke("pos:offline:queue-cash-movement", payload),
    listOutbox: () => ipcRenderer.invoke("pos:offline:list-outbox"),
    retryOutboxItem: (id) => ipcRenderer.invoke("pos:offline:retry-outbox-item", id),
    discardOutboxItem: (id) => ipcRenderer.invoke("pos:offline:discard-outbox-item", id),
    getOfflineSession: () => ipcRenderer.invoke("pos:offline:get-offline-session"),
    saveOfflineSession: (session) => ipcRenderer.invoke("pos:offline:save-offline-session", session),
    syncNow: () => ipcRenderer.invoke("pos:offline:sync-now"),
    getSyncStatus: () => ipcRenderer.invoke("pos:offline:get-sync-status"),
    listHeldBills: () => ipcRenderer.invoke("pos:offline:list-held-bills"),
    saveHeldBill: (bill) => ipcRenderer.invoke("pos:offline:save-held-bill", bill),
    deleteHeldBill: (id) => ipcRenderer.invoke("pos:offline:delete-held-bill", id),
    onSyncEvent: (cb) => {
      if (typeof cb !== "function") return () => {};
      const listener = (_event, data) => cb(data);
      ipcRenderer.on("pos:offline:sync-event", listener);
      return () => ipcRenderer.removeListener("pos:offline:sync-event", listener);
    },
  },
});
