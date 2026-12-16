const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");

let mainWindow = null;

// Enforce single application instance on workstation
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function getTargetUrl() {
  const isDev = process.argv.includes("--dev") || !app.isPackaged;
  if (process.env.POS_URL) {
    return process.env.POS_URL;
  }
  return isDev
    ? "http://localhost:3000/admin/pos"
    : "https://quickcart-nu-nine.vercel.app/admin/pos";
}

const {
  ALLOWED_PAPER_WIDTHS,
  DEFAULT_SETTINGS,
  sanitizeSettings,
  safeFormatCurrency,
  safeFormatQuantity,
  sanitizeReceiptData,
} = require("./validation");

function getSettingsPath() {
  return path.join(app.getPath("userData"), "pos-settings.json");
}

function readStoredSettings() {
  try {
    const file = getSettingsPath();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      const result = sanitizeSettings(parsed, DEFAULT_SETTINGS);
      return result.sanitized;
    }
  } catch (e) {
    console.warn("Failed to read stored settings:", e);
  }
  return { ...DEFAULT_SETTINGS };
}

function writeStoredSettings(settings) {
  try {
    const file = getSettingsPath();
    const existing = readStoredSettings();
    const result = sanitizeSettings(settings, existing);
    if (!result.valid) {
      return { success: false, error: result.error };
    }
    fs.writeFileSync(file, JSON.stringify(result.sanitized, null, 2), "utf8");
    return { success: true, settings: result.sanitized };
  } catch (e) {
    console.error("Failed to write stored settings:", e);
    return { success: false, error: e.message };
  }
}

/**
 * Validates that an IPC event was invoked from an authorized window origin.
 */
function isSenderAuthorized(event) {
  if (!event || !event.senderFrame) return false;
  try {
    const senderUrl = new URL(event.senderFrame.url);
    const targetUrl = new URL(getTargetUrl());
    return senderUrl.origin === targetUrl.origin;
  } catch {
    return false;
  }
}

/**
 * Escapes characters with special meaning in HTML to prevent XSS / markup injection.
 */
function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: "QuickCart Cashier POS",
    backgroundColor: "#0f172a",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  const url = getTargetUrl();
  console.log("Loading POS interface from:", url);
  mainWindow.loadURL(url);

  // Security: Prevent navigation away from allowed QuickCart origin
  mainWindow.webContents.on("will-navigate", (event, navigationUrl) => {
    try {
      const parsedNav = new URL(navigationUrl);
      const target = new URL(url);
      if (parsedNav.origin !== target.origin) {
        event.preventDefault();
        console.warn("Blocked unauthorized navigation to:", navigationUrl);
      }
    } catch {
      event.preventDefault();
    }
  });

  // Security: Deny all new window / popup requests
  mainWindow.webContents.setWindowOpenHandler(({ url: openUrl }) => {
    console.warn("Blocked new window request to:", openUrl);
    return { action: "deny" };
  });

  // Security: Deny all permission requests (camera, geolocation, notification, etc.)
  mainWindow.webContents.session.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(false);
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  createMainWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

// ─── Shared Silent Print Implementation ──────────────────────────────────────

async function printReceiptDocument(rawReceipt, requestedPrinterName, rawPaperWidth = "80mm") {
  return new Promise((resolve) => {
    let printWindow = null;
    let timeoutTimer = null;

    const cleanup = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (printWindow && !printWindow.isDestroyed()) {
        printWindow.close();
      }
      printWindow = null;
    };

    try {
      const receipt = sanitizeReceiptData(rawReceipt);
      if (!receipt) {
        return resolve({ success: false, error: "Invalid receipt payload" });
      }

      // Strictly whitelist paperWidth to prevent CSS / markup injection
      const paperWidth = ALLOWED_PAPER_WIDTHS.includes(rawPaperWidth) ? rawPaperWidth : "80mm";

      printWindow = new BrowserWindow({
        show: false,
        width: 320,
        height: 600,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
        },
      });

      // Cleanup timeout after 15 seconds to prevent hidden window leaks
      timeoutTimer = setTimeout(() => {
        cleanup();
        resolve({ success: false, error: "Print operation timed out after 15s" });
      }, 15000);

      const is58 = paperWidth === "58mm";
      const bodyWidth = is58 ? "54mm" : "76mm";
      const fontSize = is58 ? "10px" : "11px";

      const itemsHtml = (receipt.items || [])
        .map(
          (item) => `
        <div style="display:flex; justify-content:space-between; margin-bottom:4px; font-size:${fontSize};">
          <span style="width:48%; text-overflow:ellipsis; overflow:hidden; white-space:nowrap;">${escapeHtml(
            item.name
          )}</span>
          <span style="width:16%; text-align:center;">${escapeHtml(safeFormatQuantity(item.quantity))}</span>
          <span style="width:16%; text-align:right;">₹${safeFormatCurrency(item.price, 0)}</span>
          <span style="width:20%; text-align:right; font-weight:bold;">₹${safeFormatCurrency(
            item.total,
            0
          )}</span>
        </div>`
        )
        .join("");

      const dateStr = receipt.createdAt
        ? new Date(receipt.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
        : new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Receipt - ${escapeHtml(receipt.orderNumber)}</title>
  <style>
    @page {
      size: ${paperWidth} auto;
      margin: 0;
    }
    body {
      margin: 0;
      padding: 6px;
      font-family: 'Courier New', Courier, monospace;
      font-size: ${fontSize};
      color: #000;
      background: #fff;
      width: ${bodyWidth};
    }
    .text-center { text-align: center; }
    .divider { border-top: 1px dashed #000; margin: 6px 0; }
    .bold { font-weight: bold; }
    .flex-between { display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="text-center">
    <h2 style="margin:0; font-size:14px; text-transform:uppercase;">${escapeHtml(receipt.storeName)}</h2>
    <div style="font-size:10px;">${escapeHtml(receipt.storeAddress)}</div>
    ${receipt.storePhone ? `<div style="font-size:10px;">Ph: ${escapeHtml(receipt.storePhone)}</div>` : ""}
  </div>

  <div class="divider"></div>

  <div class="flex-between">
    <span class="bold">ORDER: ${escapeHtml(receipt.orderNumber)}</span>
    <span>[${escapeHtml(receipt.channel || "POS")}]</span>
  </div>
  <div style="font-size:10px; color:#333;">${escapeHtml(dateStr)}</div>
  ${receipt.cashierName ? `<div style="font-size:10px;">Cashier: ${escapeHtml(receipt.cashierName)}</div>` : ""}
  ${
    receipt.customerName && receipt.customerName !== "Walk-in Customer"
      ? `<div style="font-size:10px;">Customer: ${escapeHtml(receipt.customerName)}</div>`
      : ""
  }

  <div class="divider"></div>

  <div style="display:flex; justify-content:space-between; font-weight:bold; font-size:10px; margin-bottom:4px;">
    <span style="width:48%;">ITEM</span>
    <span style="width:16%; text-align:center;">QTY</span>
    <span style="width:16%; text-align:right;">RATE</span>
    <span style="width:20%; text-align:right;">AMT</span>
  </div>
  <div class="divider"></div>

  ${itemsHtml}

  <div class="divider"></div>

  <div class="flex-between"><span>Subtotal:</span><span>₹${safeFormatCurrency(receipt.subtotal, 2)}</span></div>
  ${
    receipt.discount > 0
      ? `<div class="flex-between"><span>Discount:</span><span>-₹${safeFormatCurrency(receipt.discount, 2)}</span></div>`
      : ""
  }
  <div class="flex-between bold" style="font-size:13px; border-top:1px solid #000; border-bottom:1px solid #000; padding:3px 0; margin:4px 0;">
    <span>NET TOTAL:</span><span>₹${safeFormatCurrency(receipt.total, 2)}</span>
  </div>

  <div class="flex-between"><span>Payment Method:</span><span class="bold">${escapeHtml(
    receipt.paymentMethod
  )}</span></div>
  ${
    receipt.paymentMethod === "CASH" && receipt.tendered !== undefined
      ? `<div class="flex-between"><span>Tendered:</span><span>₹${safeFormatCurrency(receipt.tendered, 2)}</span></div>
         <div class="flex-between bold"><span>Change Due:</span><span>₹${safeFormatCurrency(
           receipt.changeDue || 0,
           2
         )}</span></div>`
      : ""
  }
  ${receipt.reference ? `<div style="font-size:10px;">Ref: ${escapeHtml(receipt.reference)}</div>` : ""}

  <div class="divider"></div>
  <div class="text-center" style="font-size:10px; margin-top:8px;">
    <div class="bold">*** THANK YOU ***</div>
    <div>Please Visit Again!</div>
  </div>
  <div style="height: 25px;"></div>
</body>
</html>`;

      printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

      printWindow.webContents.on("did-fail-load", (event, errorCode, errorDescription) => {
        cleanup();
        resolve({ success: false, error: `Failed to load receipt HTML: ${errorDescription}` });
      });

      printWindow.webContents.on("did-finish-load", async () => {
        try {
          // Validate printer name against OS printers list
          let deviceNameToUse = undefined;
          if (requestedPrinterName) {
            const availablePrinters = await printWindow.webContents.getPrintersAsync();
            const exists = availablePrinters.some((p) => p.name === requestedPrinterName);
            if (exists) {
              deviceNameToUse = requestedPrinterName;
            } else {
              console.warn(
                `Requested printer "${requestedPrinterName}" not found. Falling back to default.`
              );
            }
          }

          printWindow.webContents.print(
            {
              silent: true,
              printBackground: true,
              deviceName: deviceNameToUse,
              margins: { marginType: "none" },
            },
            (success, failureReason) => {
              cleanup();
              if (success) {
                resolve({ success: true });
              } else {
                console.error("Print execution failed:", failureReason);
                resolve({ success: false, error: failureReason });
              }
            }
          );
        } catch (printErr) {
          cleanup();
          resolve({ success: false, error: printErr.message });
        }
      });
    } catch (err) {
      cleanup();
      console.error("Print receipt exception:", err);
      resolve({ success: false, error: err.message });
    }
  });
}

// ─── IPC Handlers ──────────────────────────────────────────────────────────

// 1. Get system printers list
ipcMain.handle("pos:get-printers", async (event) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  if (!mainWindow) return [];
  try {
    const list = await mainWindow.webContents.getPrintersAsync();
    return list.map((p) => ({
      name: p.name,
      isDefault: Boolean(p.isDefault),
      status: p.status,
    }));
  } catch (err) {
    console.error("Failed to query printers:", err);
    return [];
  }
});

// 2. Silent receipt printing
ipcMain.handle("pos:print-receipt", async (event, receipt, printerName) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  const settings = readStoredSettings();
  const effectivePrinter = printerName || settings.printerName;
  return await printReceiptDocument(receipt, effectivePrinter, settings.paperWidth || "80mm");
});

// 3. Test print alignment (Direct function call - no private API)
ipcMain.handle("pos:test-print", async (event, printerName) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  const dummyReceipt = {
    orderNumber: "TEST-ALIGN-01",
    channel: "POS",
    storeName: "QuickCart Alignment Check",
    storeAddress: "Printer Calibration Check",
    createdAt: new Date().toISOString(),
    cashierName: "Admin",
    customerName: "Calibration Test",
    items: [
      { name: "80mm Alignment Grid", quantity: 1, price: 100, total: 100 },
      { name: "Feed Line Calibration", quantity: 1, price: 0, total: 0 },
    ],
    subtotal: 100,
    discount: 0,
    total: 100,
    paymentMethod: "CASH",
    tendered: 100,
    changeDue: 0,
  };

  const settings = readStoredSettings();
  const targetPrinter = printerName || settings.printerName;
  return await printReceiptDocument(dummyReceipt, targetPrinter, settings.paperWidth || "80mm");
});

// 4. Settings Management
ipcMain.handle("pos:get-settings", async (event) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  return readStoredSettings();
});

ipcMain.handle("pos:set-settings", async (event, newSettings) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  return writeStoredSettings(newSettings);
});

// 5. App version
ipcMain.handle("pos:get-version", (event) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  return app.getVersion();
});
