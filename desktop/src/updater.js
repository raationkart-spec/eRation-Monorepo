/**
 * Safe Electron Auto-Updater controller for QuickCart Desktop POS.
 *
 * Guarantees:
 * - No-ops in development (`!isPackaged`) so local runs never throw.
 * - Downloads updates silently in the background (`autoDownload = true`) and installs on app quit.
 * - Swallows offline/network errors cleanly so Wi-Fi blips never disrupt cashier billing.
 * - Refuses manual `installNow()` if the USB thermal print queue is actively printing or has queued jobs.
 */
function createDesktopUpdater({ isPackaged, autoUpdater, getPrintQueueStatus, logger = console }) {
  const state = {
    status: "idle", // idle | checking | available | downloaded | up-to-date | error
    version: null,
    error: null,
    lastCheckedAt: null,
  };

  let intervalTimer = null;
  let initialTimer = null;

  const safeCheck = async () => {
    if (!isPackaged || !autoUpdater) return;
    try {
      state.status = "checking";
      state.error = null;
      state.lastCheckedAt = new Date().toISOString();
      await autoUpdater.checkForUpdates();
    } catch (err) {
      state.status = "error";
      state.error = err?.message || "Update check failed";
      logger.warn("[POS Updater] Update check failed (offline or network issue):", state.error);
    }
  };

  const start = () => {
    if (!isPackaged || !autoUpdater) {
      return { started: false, reason: "Not packaged" };
    }

    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on("update-available", (info) => {
      state.status = "available";
      state.version = info?.version || null;
      state.error = null;
      logger.log("[POS Updater] Update available:", state.version);
    });

    autoUpdater.on("update-not-available", () => {
      state.status = "up-to-date";
      state.error = null;
    });

    autoUpdater.on("update-downloaded", (info) => {
      state.status = "downloaded";
      state.version = info?.version || state.version;
      state.error = null;
      logger.log("[POS Updater] Update downloaded and ready to install on quit:", state.version);
    });

    autoUpdater.on("error", (err) => {
      state.status = "error";
      state.error = err?.message || "Auto-update error";
      logger.warn("[POS Updater] Error:", state.error);
    });

    // Initial check 15s after launch, then every 4 hours
    initialTimer = setTimeout(() => {
      safeCheck();
    }, 15_000);

    intervalTimer = setInterval(() => {
      safeCheck();
    }, 4 * 60 * 60 * 1000);

    return { started: true };
  };

  const stop = () => {
    if (initialTimer) clearTimeout(initialTimer);
    if (intervalTimer) clearInterval(intervalTimer);
    initialTimer = null;
    intervalTimer = null;
  };

  const getStatus = () => ({ ...state });

  const installNow = () => {
    if (!isPackaged || !autoUpdater) {
      return { success: false, error: "Auto-updater is only active in packaged desktop builds." };
    }
    if (state.status !== "downloaded") {
      return { success: false, error: "No downloaded update is ready to install yet." };
    }

    const queueStatus = typeof getPrintQueueStatus === "function" ? getPrintQueueStatus() : null;
    if (queueStatus && (queueStatus.processing || queueStatus.queued > 0)) {
      return {
        success: false,
        error: "Cannot restart while thermal receipts are still printing. Please wait a few seconds.",
      };
    }

    autoUpdater.quitAndInstall(false, true);
    return { success: true };
  };

  return {
    start,
    stop,
    checkNow: safeCheck,
    getStatus,
    installNow,
  };
}

module.exports = { createDesktopUpdater };
