const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { execFile } = require("child_process");


// Optional crash reporting: only active when SENTRY_DSN is set; never blocks startup.
if (process.env.SENTRY_DSN) {
  try {
    require("@sentry/electron/main").init({
      dsn: process.env.SENTRY_DSN,
      sendDefaultPii: false,
      beforeSend(event) {
        if (event.request) delete event.request.data;
        delete event.user;
        return event;
      },
    });
  } catch (_) {
    /* Sentry unavailable: continue without it */
  }
}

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
const { SerializedPrintQueue } = require("./printQueue");
const { createDesktopUpdater } = require("./updater");

let desktopUpdater = null;

let reusablePrintWindow = null;
let cachedPrinters = [];
let cachedPrintersAt = 0;

function getFailedPrintsPath() {
  return path.join(app.getPath("userData"), "failed-print-jobs.json");
}

function loadFailedPrintJobs() {
  try {
    const file = getFailedPrintsPath();
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    }
  } catch {
    // ignore corrupt queue file
  }
  return [];
}

function saveFailedPrintJobs(jobs) {
  try {
    fs.writeFileSync(getFailedPrintsPath(), JSON.stringify(jobs, null, 2), "utf8");
  } catch (e) {
    console.warn("Failed to persist failed print jobs:", e);
  }
}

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
    title: "Semart Cashier POS",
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

  // Store Wi-Fi blip resilience: show a clean reconnecting screen and auto-retry every 3s
  let reconnectTimer = null;
  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    if (errorCode === -3) return; // ERR_ABORTED (normal navigation cancel)
    if (validatedURL && validatedURL.startsWith("data:")) return;
    console.warn(`POS load failed (${errorCode}: ${errorDescription}). Scheduling auto-reconnect...`);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    const offlineHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Reconnecting...</title></head>
      <body style="margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0f172a;color:#f8fafc;font-family:system-ui,sans-serif;text-align:center;padding:24px;">
        <div style="font-size:40px;margin-bottom:12px;">⚡</div>
        <h1 style="margin:0 0 8px;font-size:20px;">Store Network Temporarily Unavailable</h1>
        <p style="margin:0 0 20px;color:#94a3b8;font-size:14px;">Semart POS is automatically reconnecting every 3 seconds...</p>
        <p style="margin:0;color:#64748b;font-size:12px;">${escapeHtml(errorDescription || "Connection interrupted")}</p>
      </body></html>`;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(offlineHtml)}`);
    }
    reconnectTimer = setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL(url);
      }
    }, 3000);
  });

  mainWindow.webContents.on("did-finish-load", () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  });

  // Recover automatically if the Chromium renderer process crashes or goes blank
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.warn("POS renderer process gone:", details?.reason);
    if (mainWindow && !mainWindow.isDestroyed()) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.loadURL(url);
        }
      }, 1000);
    }
  });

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
    if (reusablePrintWindow && !reusablePrintWindow.isDestroyed()) {
      reusablePrintWindow.close();
      reusablePrintWindow = null;
    }
  });
}

app.whenReady().then(() => {
  createMainWindow();

  // Initialize silent GitHub Releases auto-updater (packaged Windows NSIS builds only)
  try {
    const { autoUpdater } = require("electron-updater");
    desktopUpdater = createDesktopUpdater({
      isPackaged: app.isPackaged,
      autoUpdater,
      getPrintQueueStatus: () => getPrintQueue().getStatus(),
    });
    desktopUpdater.start();
  } catch (err) {
    console.warn("electron-updater not available:", err.message);
  }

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

// ─── Reusable Hidden Print Window & Serialized FIFO Queue (RETSOL RTP-81 USB) ──

function getOrCreatePrintWindow() {
  if (reusablePrintWindow && !reusablePrintWindow.isDestroyed()) {
    return reusablePrintWindow;
  }
  reusablePrintWindow = new BrowserWindow({
    show: false,
    paintWhenInitiallyHidden: true,
    width: 320,
    height: 600,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
    },
  });
  reusablePrintWindow.on("closed", () => {
    reusablePrintWindow = null;
  });
  return reusablePrintWindow;
}

function destroyPrintWindow() {
  if (reusablePrintWindow && !reusablePrintWindow.isDestroyed()) {
    reusablePrintWindow.destroy();
  }
  reusablePrintWindow = null;
}

const VIRTUAL_PRINTER_RE = /microsoft print to pdf|microsoft xps|onenote|fax/i;
const THERMAL_PRINTER_RE = /retsol|rtp|pos|thermal|epson|tvs|bixolon|star|xprinter/i;

async function resolveDeviceName(win, requestedPrinterName) {
  const now = Date.now();
  if (cachedPrinters.length === 0 || now - cachedPrintersAt > 30000) {
    cachedPrinters = await win.webContents.getPrintersAsync();
    cachedPrintersAt = now;
  }

  if (requestedPrinterName) {
    const exact = cachedPrinters.find((p) => p.name === requestedPrinterName);
    if (exact) return exact.name;
    console.warn(`Requested printer "${requestedPrinterName}" not found.`);
  }

  // Auto-select a thermal printer if none was passed or saved printer is missing
  const thermal = cachedPrinters.find((p) => THERMAL_PRINTER_RE.test(p.name));
  if (thermal) return thermal.name;

  // Fall back to default printer only if it is not a virtual PDF/XPS writer (which hangs silent print)
  const defaultPrinter = cachedPrinters.find((p) => p.isDefault && !VIRTUAL_PRINTER_RE.test(p.name));
  if (defaultPrinter) return defaultPrinter.name;

  const anyPhysical = cachedPrinters.find((p) => !VIRTUAL_PRINTER_RE.test(p.name));
  if (anyPhysical) return anyPhysical.name;

  throw new Error("No physical thermal printer found. Please connect RETSOL RTP-81 and select it in POS.");
}

function printHtmlSilent(html, requestedPrinterName) {
  return new Promise((resolve) => {
    let timeoutTimer = null;
    let settled = false;
    let win = null;
    const tmpHtmlPath = path.join(
      os.tmpdir(),
      `semart-print-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.html`
    );

    const cleanupTmp = () => {
      try {
        if (fs.existsSync(tmpHtmlPath)) fs.unlinkSync(tmpHtmlPath);
      } catch {
        // ignore temp cleanup error
      }
    };

    const finish = (result, shouldDestroy = false) => {
      if (settled) return;
      settled = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (win && !win.isDestroyed()) {
        win.webContents.removeAllListeners("did-finish-load");
        win.webContents.removeAllListeners("did-fail-load");
      }
      if (shouldDestroy) {
        destroyPrintWindow();
      }
      cleanupTmp();
      resolve(result);
    };

    try {
      fs.writeFileSync(tmpHtmlPath, html, "utf8");
      win = getOrCreatePrintWindow();

      timeoutTimer = setTimeout(() => {
        finish({ success: false, error: "Print operation timed out after 15s" }, true);
      }, 15000);

      win.webContents.once("did-fail-load", (_event, _code, desc) => {
        finish({ success: false, error: `Failed to load print HTML: ${desc}` }, true);
      });

      win.webContents.once("did-finish-load", async () => {
        try {
          const deviceNameToUse = await resolveDeviceName(win, requestedPrinterName);
          // Allow Chromium hidden window to complete layout/paint before silent print
          await new Promise((r) => setTimeout(r, 150));
          win.webContents.print(
            {
              silent: true,
              printBackground: true,
              deviceName: deviceNameToUse,
              margins: { marginType: "none" },
            },
            (success, failureReason) => {
              if (success) {
                finish({ success: true }, false);
              } else {
                console.error("Print execution failed:", failureReason);
                finish({ success: false, error: failureReason || "Printer rejected job" }, false);
              }
            }
          );
        } catch (printErr) {
          finish({ success: false, error: printErr.message }, true);
        }
      });

      win.loadFile(tmpHtmlPath);
    } catch (err) {
      finish({ success: false, error: err.message }, true);
    }
  });
}

function buildOnlineOrderSlipHtml(order, rawPaperWidth = "80mm") {
  const paperWidth = ALLOWED_PAPER_WIDTHS.includes(rawPaperWidth) ? rawPaperWidth : "80mm";
  const bodyWidth = paperWidth === "58mm" ? "52mm" : "72mm";
  const fontSize = paperWidth === "58mm" ? "11px" : "12px";

  const itemsHtml = (Array.isArray(order?.items) ? order.items : [])
    .map(
      (item) => `
      <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:5px; font-size:${fontSize};">
        <div style="width:68%; padding-right:4px;">
          <div>[ ] <strong>${escapeHtml(item.name)}</strong></div>
          <div style="font-size:10px;">${escapeHtml(item.unit)}${item.itemCode ? ` • #${escapeHtml(item.itemCode)}` : ""}</div>
        </div>
        <div style="width:12%; text-align:center; font-weight:bold;">x${escapeHtml(safeFormatQuantity(item.quantity))}</div>
        <div style="width:20%; text-align:right;">₹${safeFormatCurrency(item.subtotal ?? item.price * item.quantity, 2)}</div>
      </div>`
    )
    .join("");

  const dateStr = order?.createdAt
    ? new Date(order.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
    : new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Order Slip - ${escapeHtml(order?.orderNumber)}</title>
  <style>
    @page { margin: 0; }
    body { margin: 0 auto; padding: 4px 2px 24px 2px; font-family: 'Courier New', Courier, monospace; font-size: ${fontSize}; color: #000; background: #fff; width: ${bodyWidth}; line-height: 1.3; }
    .hr { border-top: 1px dashed #000; margin: 6px 0; }
    .box { border: 1.5px solid #000; padding: 5px; margin: 6px 0; text-align: center; }
  </style>
</head>
<body>
  <div style="text-align:center;">
    <div style="font-size:15px; font-weight:bold;">SEMART SUPERMARKET</div>
    <div style="font-size:12px; font-weight:bold;">ONLINE ORDER PACKING SLIP</div>
    <div style="font-size:11px;">Order: <strong>${escapeHtml(order?.orderNumber)}</strong></div>
    <div style="font-size:10px;">${escapeHtml(dateStr)} IST</div>
  </div>
  <div class="hr"></div>
  <div style="font-size:11px;">
    <div><strong>Customer:</strong> ${escapeHtml(order?.customerName)}</div>
    <div><strong>Phone:</strong> ${escapeHtml(order?.customerPhone)}</div>
    <div><strong>Address:</strong> ${escapeHtml(order?.addressLine)}</div>
    ${order?.notes ? `<div><strong>Notes:</strong> ${escapeHtml(order.notes)}</div>` : ""}
  </div>
  <div class="hr"></div>
  ${itemsHtml}
  <div class="hr"></div>
  <div class="box">
    <div style="font-size:11px; font-weight:bold;">COLLECT ON DELIVERY (${escapeHtml(order?.paymentMethod || "COD")})</div>
    <div style="font-size:16px; font-weight:bold;">₹${safeFormatCurrency(order?.total, 2)}</div>
  </div>
  <div style="text-align:center; font-size:10px; margin-top:8px;">Packed &amp; Verified — Thank you!</div>
</body>
</html>`;
}

async function printReceiptDocument(rawReceipt, requestedPrinterName, rawPaperWidth = "80mm") {
  const receipt = sanitizeReceiptData(rawReceipt);
  if (!receipt) {
    return { success: false, error: "Invalid receipt payload" };
  }

  const paperWidth = ALLOWED_PAPER_WIDTHS.includes(rawPaperWidth) ? rawPaperWidth : "80mm";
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
    @page { margin: 0; }
    body { margin: 0; padding: 6px; font-family: 'Courier New', Courier, monospace; font-size: ${fontSize}; color: #000; background: #fff; width: ${bodyWidth}; }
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
  <div class="flex-between"><span>Payment Method:</span><span class="bold">${escapeHtml(receipt.paymentMethod)}</span></div>
  ${
    receipt.paymentMethod === "CASH" && receipt.tendered !== undefined
      ? `<div class="flex-between"><span>Tendered:</span><span>₹${safeFormatCurrency(receipt.tendered, 2)}</span></div>
         <div class="flex-between bold"><span>Change Due:</span><span>₹${safeFormatCurrency(receipt.changeDue || 0, 2)}</span></div>`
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

  return await printHtmlSilent(html, requestedPrinterName);
}

function buildReceiptBlocks(receipt, paperWidth = "80mm") {
  const dateStr = new Date(receipt.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
  const blocks = [
    { type: "center", text: String(receipt.storeName || "SEMART SUPERMARKET").toUpperCase(), bold: true },
    { type: "center", text: String(receipt.storeAddress || ""), bold: false },
  ];
  if (receipt.storePhone) {
    blocks.push({ type: "center", text: `Ph: ${receipt.storePhone}`, bold: false });
  }
  blocks.push({ type: "divider" });
  blocks.push({ type: "pair", left: `ORDER: ${receipt.orderNumber}`, right: `[${receipt.channel}]`, bold: true });
  blocks.push({ type: "line", text: dateStr, bold: false });
  if (receipt.cashierName) blocks.push({ type: "line", text: `Cashier: ${receipt.cashierName}`, bold: false });
  if (receipt.customerName && receipt.customerName !== "Walk-in Customer") {
    blocks.push({
      type: "line",
      text: `Customer: ${receipt.customerName}${receipt.customerPhone ? ` (${receipt.customerPhone})` : ""}`,
      bold: false,
    });
  }
  blocks.push({ type: "divider" });
  blocks.push({ type: "pair", left: "ITEM (QTY x RATE)", right: "AMT", bold: true });
  for (const item of receipt.items || []) {
    const qty = safeFormatQuantity(item.quantity);
    const rate = safeFormatCurrency(item.price, 0);
    const amt = safeFormatCurrency(item.total, 0);
    blocks.push({ type: "pair", left: `${item.name} (${qty} x Rs.${rate})`, right: `Rs.${amt}`, bold: false });
  }
  blocks.push({ type: "divider" });
  blocks.push({ type: "pair", left: "Subtotal:", right: `Rs.${safeFormatCurrency(receipt.subtotal, 2)}`, bold: false });
  if (receipt.discount > 0) {
    blocks.push({ type: "pair", left: "Discount:", right: `-Rs.${safeFormatCurrency(receipt.discount, 2)}`, bold: false });
  }
  blocks.push({ type: "pair", left: "NET TOTAL:", right: `Rs.${safeFormatCurrency(receipt.total, 2)}`, bold: true });
  blocks.push({ type: "pair", left: "Payment:", right: String(receipt.paymentMethod || "CASH"), bold: true });
  if (receipt.paymentMethod === "CASH" && receipt.tendered !== undefined) {
    blocks.push({ type: "pair", left: "Tendered:", right: `Rs.${safeFormatCurrency(receipt.tendered, 2)}`, bold: false });
    blocks.push({ type: "pair", left: "Change Due:", right: `Rs.${safeFormatCurrency(receipt.changeDue || 0, 2)}`, bold: true });
  }
  if (receipt.reference) {
    blocks.push({ type: "line", text: `Ref: ${receipt.reference}`, bold: false });
  }
  blocks.push({ type: "divider" });
  blocks.push({ type: "center", text: "*** THANK YOU ***", bold: true });
  blocks.push({ type: "center", text: "Please Visit Again!", bold: false });
  return { orderNumber: receipt.orderNumber, paperWidth, blocks };
}

function buildOrderSlipBlocks(order, paperWidth = "80mm") {
  const dateStr = new Date(order?.createdAt || Date.now()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
  const blocks = [
    { type: "center", text: "SEMART SUPERMARKET", bold: true },
    { type: "center", text: "ONLINE ORDER PACKING SLIP", bold: true },
    { type: "center", text: `Order: ${order?.orderNumber || ""}`, bold: false },
    { type: "center", text: `${dateStr} IST`, bold: false },
    { type: "divider" },
    { type: "line", text: `Customer: ${order?.customerName || ""}`, bold: false },
    { type: "line", text: `Phone: ${order?.customerPhone || ""}`, bold: false },
    { type: "line", text: `Address: ${order?.addressLine || ""}`, bold: false },
  ];
  if (order?.notes) blocks.push({ type: "line", text: `Notes: ${order.notes}`, bold: false });
  blocks.push({ type: "divider" });
  blocks.push({ type: "pair", left: "[ ] ITEM", right: "QTY / AMT", bold: true });
  for (const item of Array.isArray(order?.items) ? order.items : []) {
    const qty = safeFormatQuantity(item.quantity);
    const amt = safeFormatCurrency(item.subtotal, 0);
    blocks.push({
      type: "pair",
      left: `[ ] ${item.name} (${item.unit || ""})`,
      right: `x${qty} Rs.${amt}`,
      bold: false,
    });
  }
  blocks.push({ type: "divider" });
  blocks.push({
    type: "pair",
    left: `COLLECT (${order?.paymentMethod || "COD"}):`,
    right: `Rs.${safeFormatCurrency(order?.total, 2)}`,
    bold: true,
  });
  blocks.push({ type: "center", text: "Packed & Verified - Thank you!", bold: false });
  return { orderNumber: order?.orderNumber || "", paperWidth, blocks };
}

async function printWindowsNative(jobPayload, requestedPrinterName) {
  let jsonTmpPath = null;
  try {
    const win = getOrCreatePrintWindow();
    const deviceName = await resolveDeviceName(win, requestedPrinterName);
    const psSrc = fs.readFileSync(path.join(__dirname, "winPrint.ps1"), "utf8");
    const psTmpPath = path.join(os.tmpdir(), "semart-win-print-v2.ps1");
    fs.writeFileSync(psTmpPath, psSrc, "utf8");

    jsonTmpPath = path.join(
      os.tmpdir(),
      `semart-print-job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.json`
    );
    fs.writeFileSync(jsonTmpPath, JSON.stringify(jobPayload), "utf8");

    return await new Promise((resolve) => {
      execFile(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          psTmpPath,
          "-JsonPath",
          jsonTmpPath,
          "-PrinterName",
          deviceName,
        ],
        { timeout: 15000, windowsHide: true },
        (err, _stdout, stderr) => {
          try {
            if (jsonTmpPath && fs.existsSync(jsonTmpPath)) fs.unlinkSync(jsonTmpPath);
          } catch {
            // ignore cleanup error
          }
          if (err) {
            const msg = (stderr || err.message || "Windows print failed").trim();
            console.error("Windows native print failed:", msg);
            resolve({ success: false, error: msg });
          } else {
            resolve({ success: true });
          }
        }
      );
    });
  } catch (e) {
    try {
      if (jsonTmpPath && fs.existsSync(jsonTmpPath)) fs.unlinkSync(jsonTmpPath);
    } catch {
      // ignore
    }
    return { success: false, error: e?.message || "Windows print error" };
  }
}

let printQueue = null;
function getPrintQueue() {
  if (!printQueue) {
    printQueue = new SerializedPrintQueue({
      loadFailed: loadFailedPrintJobs,
      saveFailed: saveFailedPrintJobs,
      executor: async (entry) => {
        const paperWidth = entry.paperWidth || "80mm";
        if (process.platform === "win32") {
          if (entry.kind === "order-slip") {
            return await printWindowsNative(
              buildOrderSlipBlocks(entry.payload, paperWidth),
              entry.printerName
            );
          }
          const receipt = sanitizeReceiptData(entry.payload);
          if (!receipt) return { success: false, error: "Invalid receipt payload" };
          return await printWindowsNative(
            buildReceiptBlocks(receipt, paperWidth),
            entry.printerName
          );
        }
        if (entry.kind === "order-slip") {
          const html = buildOnlineOrderSlipHtml(entry.payload, paperWidth);
          return await printHtmlSilent(html, entry.printerName);
        }
        return await printReceiptDocument(entry.payload, entry.printerName, paperWidth);
      },
    });
  }
  return printQueue;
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

// 2. Silent receipt printing (serialized FIFO queue)
ipcMain.handle("pos:print-receipt", async (event, receipt, printerName) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  const settings = readStoredSettings();
  const effectivePrinter = printerName || settings.printerName;
  return await getPrintQueue().enqueue({
    kind: "receipt",
    orderNumber: receipt?.orderNumber || "POS",
    payload: receipt,
    printerName: effectivePrinter,
    paperWidth: settings.paperWidth || "80mm",
  });
});

// 2b. Silent online order packing slip printing (Accept & Print)
ipcMain.handle("pos:print-order-slip", async (event, orderData, printerName) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  const settings = readStoredSettings();
  const effectivePrinter = printerName || settings.printerName;
  return await getPrintQueue().enqueue({
    kind: "order-slip",
    orderNumber: orderData?.orderNumber || "ONLINE",
    payload: orderData,
    printerName: effectivePrinter,
    paperWidth: settings.paperWidth || "80mm",
  });
});

// 2c. Print queue status & failed-job retry (paper-out recovery)
ipcMain.handle("pos:get-print-queue-status", async (event) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  return getPrintQueue().getStatus();
});

ipcMain.handle("pos:retry-failed-prints", async (event) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  return await getPrintQueue().retryFailed();
});

ipcMain.handle("pos:clear-failed-prints", async (event) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  return getPrintQueue().clearFailed();
});

// 3. Test print alignment (serialized FIFO queue)
ipcMain.handle("pos:test-print", async (event, printerName) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  const dummyReceipt = {
    orderNumber: "TEST-ALIGN-01",
    channel: "POS",
    storeName: "Semart Alignment Check",
    storeAddress: "RETSOL RTP-81 80mm USB Check",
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
  return await getPrintQueue().enqueue({
    kind: "receipt",
    orderNumber: "TEST-ALIGN-01",
    payload: dummyReceipt,
    printerName: targetPrinter,
    paperWidth: settings.paperWidth || "80mm",
  });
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

// 5. App version & Auto-Updater IPC
ipcMain.handle("pos:get-version", (event) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  return app.getVersion();
});

ipcMain.handle("pos:get-update-status", (event) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  return desktopUpdater ? desktopUpdater.getStatus() : { status: "idle", version: null, error: null };
});

ipcMain.handle("pos:install-update-now", (event) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  return desktopUpdater
    ? desktopUpdater.installNow()
    : { success: false, error: "Updater is not initialized" };
});
