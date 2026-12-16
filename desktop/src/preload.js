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
   * Silently prints an 80mm/58mm thermal receipt.
   */
  printReceipt: (receiptData, printerName) =>
    ipcRenderer.invoke("pos:print-receipt", receiptData, printerName),

  /**
   * Sends a test alignment print to the configured printer.
   */
  testPrint: (printerName) => ipcRenderer.invoke("pos:test-print", printerName),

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
});
