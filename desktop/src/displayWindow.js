const { getCustomerDisplayUrl, isAllowedNavigationUrl } = require("./validation");

/**
 * Manages the secondary customer-facing display BrowserWindow.
 * Opens fullscreen on a secondary monitor when available, locked to /pos/display on the same origin.
 */
function createDisplayWindowManager({ BrowserWindow, screen, getTargetUrl, preloadPath }) {
  let displayWindow = null;

  function openCustomerDisplay() {
    if (displayWindow && !displayWindow.isDestroyed()) {
      if (displayWindow.isMinimized()) displayWindow.restore();
      displayWindow.focus();
      return { success: true, alreadyOpen: true };
    }

    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const secondary = displays.find((d) => d.id !== primary.id) || primary;
    const hasSecondary = displays.length > 1 && secondary.id !== primary.id;

    const targetUrl = getTargetUrl();
    const displayUrl = getCustomerDisplayUrl(targetUrl);

    displayWindow = new BrowserWindow({
      x: secondary.bounds.x,
      y: secondary.bounds.y,
      width: secondary.bounds.width,
      height: secondary.bounds.height,
      fullscreen: hasSecondary,
      autoHideMenuBar: true,
      title: "Semart Customer Display",
      backgroundColor: "#020617",
      webPreferences: {
        preload: preloadPath,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        spellcheck: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });

    displayWindow.loadURL(displayUrl);

    displayWindow.webContents.on("will-navigate", (event, navigationUrl) => {
      if (!isAllowedNavigationUrl(navigationUrl, targetUrl, { allowDisplayOnly: true })) {
        event.preventDefault();
        console.warn("Blocked unauthorized customer display navigation to:", navigationUrl);
      }
    });

    displayWindow.webContents.setWindowOpenHandler(({ url: openUrl }) => {
      console.warn("Blocked new window request from customer display to:", openUrl);
      return { action: "deny" };
    });

    displayWindow.webContents.session.setPermissionRequestHandler(
      (_webContents, _permission, callback) => {
        callback(false);
      }
    );

    displayWindow.on("closed", () => {
      displayWindow = null;
    });

    return { success: true, alreadyOpen: false, hasSecondary };
  }

  function closeCustomerDisplay() {
    if (displayWindow && !displayWindow.isDestroyed()) {
      displayWindow.close();
      displayWindow = null;
    }
  }

  return {
    openCustomerDisplay,
    closeCustomerDisplay,
    getWindow: () => displayWindow,
  };
}

module.exports = {
  createDisplayWindowManager,
};
