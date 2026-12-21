/**
 * Serialized FIFO Print Queue with persistent failure retry for USB thermal printers
 * (tuned for RETSOL RTP-81 80mm USB).
 *
 * Guarantees:
 * - Strictly 1 active print job at a time (zero USB spooler races, zero BrowserWindow RAM storms).
 * - Failed jobs (e.g., paper-out or cable unplugged) are saved for one-click retry (capped at maxFailed).
 */
class SerializedPrintQueue {
  constructor({ executor, loadFailed, saveFailed, maxFailed = 50 }) {
    if (typeof executor !== "function") {
      throw new Error("SerializedPrintQueue requires an executor function");
    }
    this.executor = executor;
    this.loadFailed = typeof loadFailed === "function" ? loadFailed : () => [];
    this.saveFailed = typeof saveFailed === "function" ? saveFailed : () => {};
    this.maxFailed = maxFailed;

    this.queue = [];
    this.processing = false;
    this.failedJobs = [];

    try {
      const initial = this.loadFailed();
      if (Array.isArray(initial)) {
        this.failedJobs = initial.slice(-this.maxFailed);
      }
    } catch {
      this.failedJobs = [];
    }
  }

  enqueue(job) {
    return new Promise((resolve) => {
      const entry = {
        id: job.id || `pj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        kind: job.kind || "receipt",
        orderNumber: job.orderNumber || "UNKNOWN",
        payload: job.payload,
        printerName: job.printerName,
        paperWidth: job.paperWidth || "80mm",
        printMode: job.printMode,
        createdAt: job.createdAt || new Date().toISOString(),
        resolve,
      };
      this.queue.push(entry);
      this._drain();
    });
  }

  async _drain() {
    if (this.processing) return;
    this.processing = true;

    while (this.queue.length > 0) {
      const entry = this.queue.shift();
      let result;
      try {
        result = await this.executor(entry);
      } catch (err) {
        result = { success: false, error: err?.message || "Print execution error" };
      }

      if (!result || !result.success) {
        this._recordFailure(entry, result?.error || "Unknown printer error");
      }

      try {
        entry.resolve(result || { success: false, error: "Unknown printer error" });
      } catch {
        // ignore resolver errors
      }
    }

    this.processing = false;
  }

  _recordFailure(entry, error) {
    const failedRecord = {
      id: entry.id,
      kind: entry.kind,
      orderNumber: entry.orderNumber,
      payload: entry.payload,
      printerName: entry.printerName,
      paperWidth: entry.paperWidth,
      printMode: entry.printMode,
      createdAt: entry.createdAt,
      failedAt: new Date().toISOString(),
      error: String(error || "Print failed").slice(0, 200),
    };
    this.failedJobs.push(failedRecord);
    if (this.failedJobs.length > this.maxFailed) {
      this.failedJobs = this.failedJobs.slice(-this.maxFailed);
    }
    this._persistFailed();
  }

  _persistFailed() {
    try {
      this.saveFailed(this.failedJobs);
    } catch {
      // ignore disk write issues
    }
  }

  async retryFailed() {
    if (this.failedJobs.length === 0) {
      return { attempted: 0, succeeded: 0, remaining: 0 };
    }
    const toRetry = [...this.failedJobs];
    this.failedJobs = [];
    this._persistFailed();

    let succeeded = 0;
    for (const job of toRetry) {
      const res = await this.enqueue(job);
      if (res && res.success) succeeded += 1;
    }

    return {
      attempted: toRetry.length,
      succeeded,
      remaining: this.failedJobs.length,
    };
  }

  clearFailed() {
    this.failedJobs = [];
    this._persistFailed();
    return { success: true, remaining: 0 };
  }

  getStatus() {
    return {
      queued: this.queue.length,
      processing: this.processing,
      failedCount: this.failedJobs.length,
      failedJobs: this.failedJobs.map((f) => ({
        id: f.id,
        kind: f.kind,
        orderNumber: f.orderNumber,
        failedAt: f.failedAt,
        error: f.error,
      })),
    };
  }
}

module.exports = { SerializedPrintQueue };
