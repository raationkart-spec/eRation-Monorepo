import { describe, it, expect, vi } from "vitest";
import { createRequire } from "module";
vi.mock("@/lib/db", () => ({ db: { $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]) } }));
import { GET as getHealth } from "@/app/api/health/route";

const require = createRequire(import.meta.url);
const { createDesktopUpdater } = require("../../desktop/src/updater.js");

function createFakeAutoUpdater() {
  const listeners = new Map<string, (...args: any[]) => void>();
  return {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    on: vi.fn((event: string, cb: (...args: any[]) => void) => {
      listeners.set(event, cb);
    }),
    emit: (event: string, ...args: any[]) => {
      const cb = listeners.get(event);
      if (cb) cb(...args);
    },
    checkForUpdates: vi.fn(async () => ({})),
    quitAndInstall: vi.fn(),
  };
}

describe("Desktop POS Auto-Updater & /api/health", () => {
  it("skips auto-updater cleanly in development (!isPackaged)", () => {
    const fake = createFakeAutoUpdater();
    const updater = createDesktopUpdater({
      isPackaged: false,
      autoUpdater: fake,
      getPrintQueueStatus: () => ({ processing: false, queued: 0 }),
    });

    expect(updater.start()).toEqual({ started: false, reason: "Not packaged" });
    expect(fake.checkForUpdates).not.toHaveBeenCalled();
    expect(updater.installNow().success).toBe(false);
  });

  it("swallows offline network errors without crashing POS", async () => {
    const fake = createFakeAutoUpdater();
    fake.checkForUpdates.mockRejectedValueOnce(new Error("net::ERR_INTERNET_DISCONNECTED"));
    const logger = { log: vi.fn(), warn: vi.fn() };

    const updater = createDesktopUpdater({
      isPackaged: true,
      autoUpdater: fake,
      getPrintQueueStatus: () => ({ processing: false, queued: 0 }),
      logger,
    });

    updater.start();
    await updater.checkNow();

    expect(updater.getStatus().status).toBe("error");
    expect(updater.getStatus().error).toContain("ERR_INTERNET_DISCONNECTED");
    updater.stop();
  });

  it("blocks installNow() while USB thermal print queue is actively printing, then allows when idle", () => {
    const fake = createFakeAutoUpdater();
    let printBusy = true;

    const updater = createDesktopUpdater({
      isPackaged: true,
      autoUpdater: fake,
      getPrintQueueStatus: () => ({ processing: printBusy, queued: 0 }),
      logger: { log: vi.fn(), warn: vi.fn() },
    });

    updater.start();
    expect(fake.autoDownload).toBe(true);
    expect(fake.autoInstallOnAppQuit).toBe(true);

    fake.emit("update-downloaded", { version: "1.0.2" });
    expect(updater.getStatus()).toMatchObject({ status: "downloaded", version: "1.0.2" });

    // Busy printing -> must refuse restart
    const blocked = updater.installNow();
    expect(blocked.success).toBe(false);
    expect(blocked.error).toContain("thermal receipts are still printing");
    expect(fake.quitAndInstall).not.toHaveBeenCalled();

    // Queue finishes -> restart allowed
    printBusy = false;
    const ok = updater.installNow();
    expect(ok.success).toBe(true);
    expect(fake.quitAndInstall).toHaveBeenCalledTimes(1);
    updater.stop();
  });

  it("returns ok=true and buildId with no-store header from GET /api/health", async () => {
    const res = await getHealth();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(typeof body.buildId).toBe("string");
  });
});
