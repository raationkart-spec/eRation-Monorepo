const { app, BrowserWindow, ipcMain, net, screen, session } = require("electron");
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
  isAllowedNavigationUrl,
  resolvePrintMode,
  sanitizeSettings,
  safeFormatCurrency,
  safeFormatQuantity,
  sanitizeReceiptData,
  sanitizeSearchQuery,
  sanitizeBarcode,
  validateQueueSalePayload,
  validateQueueCashMovementPayload,
  validateOutboxId,
  validateHeldBillId,
  validateHeldBillInput,
} = require("./validation");
const { createOfflineService } = require("./offline");
const { createShellCache, isCacheablePosRequest } = require("./shellCache");
const { createDisplayWindowManager } = require("./displayWindow");
const { SerializedPrintQueue } = require("./printQueue");
const { createDesktopUpdater } = require("./updater");
const { buildReceiptModel } = require("./receipt/receiptModel");
const { renderHtml } = require("./receipt/renderHtml");
const { encodeReceipt, encodeDrawerKick } = require("./escpos/encoder");
const { encodeTsplLabels } = require("./labels/tspl");
const { encodeZplLabels } = require("./labels/zpl");
const {
  createSecureTempDir,
  removeSecureTempDir,
  sendRawBufferToWindowsPrinter,
} = require("./escpos/rawPrint");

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

  // Store Wi-Fi blip resilience: never navigate away from an active POS page on network drops.
  // Only show a retry screen on initial uncached cold-start when no shell cache exists.
  let reconnectTimer = null;
  let targetOrigin = "";
  try {
    targetOrigin = new URL(url).origin;
  } catch {
    targetOrigin = "";
  }
  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (errorCode === -3 || isMainFrame === false) return; // ERR_ABORTED or subframe load
    if (validatedURL && validatedURL.startsWith("data:")) return;
    const currentUrl = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getURL() : "";
    if (targetOrigin && currentUrl.startsWith(targetOrigin) && !currentUrl.startsWith("data:")) {
      console.warn(`POS sub-navigation/reload failed (${errorCode}: ${errorDescription}); keeping active POS state.`);
      return;
    }
    console.warn(`POS initial load failed (${errorCode}: ${errorDescription}). Scheduling auto-retry...`);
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
    if (!isAllowedNavigationUrl(navigationUrl, url)) {
      event.preventDefault();
      console.warn("Blocked unauthorized navigation to:", navigationUrl);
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
    displayWindowManager.closeCustomerDisplay();
    if (reusablePrintWindow && !reusablePrintWindow.isDestroyed()) {
      reusablePrintWindow.close();
      reusablePrintWindow = null;
    }
  });
}

let shellCache = null;

function installShellCacheProtocol() {
  const targetUrl = getTargetUrl();
  let parsedTarget;
  try {
    parsedTarget = new URL(targetUrl);
  } catch {
    return;
  }
  const targetOrigin = parsedTarget.origin;
  const scheme = parsedTarget.protocol.replace(":", "");
  if (scheme !== "http" && scheme !== "https") return;

  shellCache = createShellCache(path.join(app.getPath("userData"), "pos-shell-cache"));

  session.defaultSession.protocol.handle(scheme, async (request) => {
    const canCache = request.method === "GET" && isCacheablePosRequest(request.url, targetOrigin);
    if (!canCache) {
      return net.fetch(request, { bypassCustomProtocolHandlers: true });
    }
    try {
      const response = await net.fetch(request, { bypassCustomProtocolHandlers: true });
      const finalPath = response.url ? new URL(response.url).pathname : new URL(request.url).pathname;
      const isLoginRedirect = finalPath.startsWith("/login") || finalPath.startsWith("/api/auth");
      if (response.ok && !isLoginRedirect) {
        const buffer = Buffer.from(await response.arrayBuffer());
        const headersObj = {};
        response.headers.forEach((value, key) => {
          headersObj[key] = value;
        });
        try {
          shellCache.write(request.url, { status: response.status, headers: headersObj, body: buffer });
        } catch (cacheErr) {
          console.warn("Failed to write POS shell cache:", cacheErr.message);
        }
        return new Response(buffer, { status: response.status, headers: headersObj });
      }
      if (response.status >= 500) {
        const cached = shellCache.read(request.url);
        if (cached) {
          return new Response(cached.body, { status: cached.status, headers: cached.headers });
        }
      }
      return response;
    } catch (networkErr) {
      const cached = shellCache.read(request.url);
      if (cached) {
        return new Response(cached.body, { status: cached.status, headers: cached.headers });
      }
      throw networkErr;
    }
  });
}

app.whenReady().then(() => {
  installShellCacheProtocol();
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
  let tmpDir = null;
  try {
    const win = getOrCreatePrintWindow();
    const deviceName = await resolveDeviceName(win, requestedPrinterName);
    const psSrc = fs.readFileSync(path.join(__dirname, "winPrint.ps1"), "utf8");
    tmpDir = createSecureTempDir();
    const psTmpPath = path.join(tmpDir, "winPrint.ps1");
    const jsonTmpPath = path.join(tmpDir, "job.json");
    fs.writeFileSync(psTmpPath, psSrc, { encoding: "utf8", mode: 0o600 });
    fs.writeFileSync(jsonTmpPath, JSON.stringify(jobPayload), { encoding: "utf8", mode: 0o600 });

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
          removeSecureTempDir(tmpDir);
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
    removeSecureTempDir(tmpDir);
    return { success: false, error: e?.message || "Windows print error" };
  }
}

async function printReceiptViaModel(rawReceipt, requestedPrinterName, paperWidth = "80mm", requestedMode) {
  const receipt = sanitizeReceiptData(rawReceipt);
  if (!receipt) {
    return { success: false, error: "Invalid receipt payload" };
  }
  const model = buildReceiptModel({ ...receipt, paperWidth });
  const settings = readStoredSettings();

  if (process.platform !== "win32" || requestedMode === "html" || settings.printMode === "html") {
    return await printHtmlSilent(renderHtml(model), requestedPrinterName);
  }

  const win = getOrCreatePrintWindow();
  const deviceName = await resolveDeviceName(win, requestedPrinterName);
  const mode = requestedMode || resolvePrintMode(settings, deviceName);

  if (mode === "html") {
    return await printHtmlSilent(renderHtml(model), deviceName);
  }

  if (mode === "escpos") {
    const rawBuffer = encodeReceipt(model, { openDrawer: Boolean(model.meta?.hasCashPayment && !receipt.suppressDrawer) });
    const rawRes = await sendRawBufferToWindowsPrinter(
      rawBuffer,
      deviceName,
      `Semart - ${model.orderNumber}`
    );
    if (rawRes.success) {
      return { success: true, mode: "escpos" };
    }
    console.warn("ESC/POS raw print failed, falling back to GDI:", rawRes.error);
  }

  return await printWindowsNative(model, deviceName);
}

let printQueue = null;
function getPrintQueue() {
  if (!printQueue) {
    printQueue = new SerializedPrintQueue({
      loadFailed: loadFailedPrintJobs,
      saveFailed: saveFailedPrintJobs,
      executor: async (entry) => {
        const paperWidth = entry.paperWidth || "80mm";
        if (entry.kind === "order-slip") {
          if (process.platform === "win32") {
            return await printWindowsNative(
              buildOrderSlipBlocks(entry.payload, paperWidth),
              entry.printerName
            );
          }
          const html = buildOnlineOrderSlipHtml(entry.payload, paperWidth);
          return await printHtmlSilent(html, entry.printerName);
        }
        return await printReceiptViaModel(
          entry.payload,
          entry.printerName,
          paperWidth,
          entry.printMode
        );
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
    printMode: settings.printMode,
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
    fssai: "12345678901234",
    createdAt: new Date().toISOString(),
    cashierName: "Admin",
    customerName: "Calibration Test",
    items: [
      { name: "80mm Alignment Grid", qtyMilli: 1000, uom: "pcs", price: 100, total: 100 },
      { name: "Loose Dal Calibration", qtyMilli: 375, uom: "kg", price: 12000, total: 4500 },
    ],
    subtotal: 4600,
    discount: 0,
    total: 4600,
    paymentMethod: "UPI",
    upiQrPayload: "upi://pay?pa=semart@upi&pn=Semart%20Supermarket&am=46.00&cu=INR&tn=TEST-ALIGN-01",
  };

  const settings = readStoredSettings();
  const targetPrinter = printerName || settings.printerName;
  return await getPrintQueue().enqueue({
    kind: "receipt",
    orderNumber: "TEST-ALIGN-01",
    payload: dummyReceipt,
    printerName: targetPrinter,
    paperWidth: settings.paperWidth || "80mm",
    printMode: settings.printMode,
  });
});

// 3b. Manual cash drawer kick (RJ11 via ESC/POS)
ipcMain.handle("pos:open-drawer", async (event, printerName) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  if (process.platform !== "win32") {
    return { success: false, error: "Cash drawer kick requires Windows ESC/POS spooler" };
  }
  try {
    const settings = readStoredSettings();
    const win = getOrCreatePrintWindow();
    const deviceName = await resolveDeviceName(win, printerName || settings.printerName);
    return await sendRawBufferToWindowsPrinter(
      encodeDrawerKick(),
      deviceName,
      "Semart Drawer Kick"
    );
  } catch (err) {
    return { success: false, error: err?.message || "Failed to open cash drawer" };
  }
});

// 3c. Raw barcode label printing (TSPL / ZPL via Windows RAW spooler)
ipcMain.handle("pos:print-labels", async (event, payload, printerName) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  if (process.platform !== "win32") {
    return { success: false, error: "Raw label printing requires Windows RAW spooler (use PDF fallback on this OS)" };
  }
  try {
    const settings = readStoredSettings();
    const targetPrinter = printerName || settings.labelPrinterName || settings.printerName;
    const win = getOrCreatePrintWindow();
    const deviceName = await resolveDeviceName(win, targetPrinter);
    const lang = (payload?.lang || settings.labelPrinterLang || "tspl").toLowerCase();
    const items = Array.isArray(payload?.items) ? payload.items : [];
    const options = { template: payload?.template === "50x25" ? "50x25" : "38x25" };
    const rawText = lang === "zpl" ? encodeZplLabels(items, options) : encodeTsplLabels(items, options);
    if (!rawText) {
      return { success: false, error: "No labels to print" };
    }
    return await sendRawBufferToWindowsPrinter(
      Buffer.from(rawText, "ascii"),
      deviceName,
      "Semart Barcode Labels"
    );
  } catch (err) {
    return { success: false, error: err?.message || "Failed to print barcode labels" };
  }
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

const displayWindowManager = createDisplayWindowManager({
  BrowserWindow,
  screen,
  getTargetUrl,
  preloadPath: path.join(__dirname, "preload.js"),
});

ipcMain.handle("pos:open-customer-display", (event) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  return displayWindowManager.openCustomerDisplay();
});

ipcMain.handle("pos:install-update-now", (event) => {
  if (!isSenderAuthorized(event)) {
    throw new Error("Unauthorized IPC sender origin");
  }
  return desktopUpdater
    ? desktopUpdater.installNow()
    : { success: false, error: "Updater is not initialized" };
});

// 6. Offline POS SQLite & Sync Engine IPC
let offlineService = null;
function getOfflineService() {
  if (!offlineService) {
    offlineService = createOfflineService({
      dbPath: path.join(app.getPath("userData"), "pos-offline.db"),
      getConfig: () => {
        const settings = readStoredSettings();
        let baseUrl = "";
        try {
          baseUrl = new URL(getTargetUrl()).origin;
        } catch {
          baseUrl = "";
        }
        return {
          baseUrl,
          terminalId: settings.terminalId,
          terminalToken: settings.terminalToken || process.env.POS_TERMINAL_TOKEN || null,
        };
      },
      getCookie: async () => {
        try {
          const cookies = await session.defaultSession.cookies.get({ url: new URL(getTargetUrl()).origin });
          return cookies.map((c) => `${c.name}=${c.value}`).join("; ") || null;
        } catch {
          return null;
        }
      },
      onEvent: (evt) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("pos:offline:sync-event", evt);
        }
      },
    });
    offlineService.startSync();
  }
  return offlineService;
}

ipcMain.handle("pos:offline:get-catalog", (event) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  return getOfflineService().getCatalog();
});

ipcMain.handle("pos:offline:search-products", (event, q) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  return getOfflineService().searchProducts(sanitizeSearchQuery(q));
});

ipcMain.handle("pos:offline:find-by-barcode", (event, code) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  const clean = sanitizeBarcode(code);
  if (!clean) return null;
  return getOfflineService().findByBarcode(clean);
});

ipcMain.handle("pos:offline:queue-sale", (event, payload) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  const check = validateQueueSalePayload(payload);
  if (!check.valid) throw new Error(check.error);
  return getOfflineService().queueSale(payload);
});

ipcMain.handle("pos:offline:get-sync-status", (event) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  return getOfflineService().getSyncStatus();
});

ipcMain.handle("pos:offline:list-held-bills", (event) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  return getOfflineService().listHeldBills();
});

ipcMain.handle("pos:offline:save-held-bill", (event, bill) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  const check = validateHeldBillInput(bill);
  if (!check.valid) throw new Error(check.error);
  return getOfflineService().saveHeldBill(check.sanitized);
});

ipcMain.handle("pos:offline:delete-held-bill", (event, id) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  if (!validateHeldBillId(id)) throw new Error("Invalid held bill id");
  return getOfflineService().deleteHeldBill(id.trim());
});

ipcMain.handle("pos:offline:queue-cash-movement", (event, payload) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  const check = validateQueueCashMovementPayload(payload);
  if (!check.valid) throw new Error(check.error);
  return getOfflineService().queueCashMovement(payload);
});

ipcMain.handle("pos:offline:list-outbox", (event) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  return getOfflineService().listOutbox();
});

ipcMain.handle("pos:offline:retry-outbox-item", (event, id) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  if (!validateOutboxId(id)) throw new Error("Invalid outbox item id");
  return getOfflineService().retryOutboxItem(id.trim());
});

ipcMain.handle("pos:offline:discard-outbox-item", (event, id) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  if (!validateOutboxId(id)) throw new Error("Invalid outbox item id");
  return getOfflineService().discardOutboxItem(id.trim());
});

ipcMain.handle("pos:offline:get-offline-session", (event) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  return getOfflineService().getOfflineSession();
});

ipcMain.handle("pos:offline:save-offline-session", (event, sessionData) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  return getOfflineService().saveOfflineSession(sessionData);
});

ipcMain.handle("pos:offline:sync-now", (event) => {
  if (!isSenderAuthorized(event)) throw new Error("Unauthorized IPC sender origin");
  return getOfflineService().syncNow();
});
