import { describe, it, expect, vi, beforeEach } from "vitest";
import { rateLimit, resetRateLimit, getRateLimitStoreSize } from "@/lib/rateLimit";
import { generateOrderNumber } from "@/lib/orderNumber";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { SerializedPrintQueue } = require("../../desktop/src/printQueue.js");

describe("10k+/Day Scaling & Electron Hardening Invariants", () => {
  beforeEach(() => {
    resetRateLimit();
  });

  it("bounds in-memory rateLimit map to <= 5,000 entries under 10,000 unique daily keys", () => {
    for (let i = 0; i < 10_000; i++) {
      expect(rateLimit(`daily_user_${i}`, 60, 60_000)).toBe(true);
    }
    expect(getRateLimitStoreSize()).toBeLessThanOrEqual(5_000);
  });

  it("uses lock-free PostgreSQL SEQUENCE via $queryRaw when available (zero hot-row lock)", async () => {
    let seq = 1000;
    const mockTx: any = {
      $queryRaw: vi.fn(async () => [{ val: String(++seq) }]),
      orderSequence: {
        upsert: vi.fn(),
      },
    };

    const num1 = await generateOrderNumber(mockTx, "POS");
    const num2 = await generateOrderNumber(mockTx, "QC");

    expect(num1).toMatch(/^POS-\d{8}-1001$/);
    expect(num2).toMatch(/^QC-\d{8}-1002$/);
    expect(mockTx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(mockTx.orderSequence.upsert).not.toHaveBeenCalled();
  });

  it("falls back to OrderSequence table only if native sequence is missing (42P01)", async () => {
    const missingErr: any = new Error('relation "order_number_seq" does not exist');
    missingErr.code = "42P01";

    const mockTx: any = {
      $queryRaw: vi.fn().mockRejectedValue(missingErr),
      orderSequence: {
        upsert: vi.fn(async () => ({ currentVal: 7 })),
      },
    };

    const num = await generateOrderNumber(mockTx, "POS");
    expect(num).toMatch(/^POS-\d{8}-0007$/);
    expect(mockTx.orderSequence.upsert).toHaveBeenCalledTimes(1);
  });

  it("serializes concurrent USB thermal print jobs strictly 1-at-a-time in FIFO order", async () => {
    let active = 0;
    let maxConcurrent = 0;
    const executedOrder: string[] = [];

    const queue = new SerializedPrintQueue({
      executor: async (entry: any) => {
        active += 1;
        maxConcurrent = Math.max(maxConcurrent, active);
        await new Promise((r) => setTimeout(r, 10));
        executedOrder.push(entry.orderNumber);
        active -= 1;
        return { success: true };
      },
    });

    const jobs = Array.from({ length: 8 }, (_, i) =>
      queue.enqueue({ kind: "receipt", orderNumber: `POS-${i + 1}`, payload: {} })
    );

    const results = await Promise.all(jobs);
    expect(results.every((r: any) => r.success)).toBe(true);
    expect(maxConcurrent).toBe(1);
    expect(executedOrder).toEqual([
      "POS-1",
      "POS-2",
      "POS-3",
      "POS-4",
      "POS-5",
      "POS-6",
      "POS-7",
      "POS-8",
    ]);
  });

  it("persists failed print jobs on paper-out and successfully retries them once refilled", async () => {
    let paperOut = true;
    let persisted: any[] = [];

    const queue = new SerializedPrintQueue({
      loadFailed: () => [],
      saveFailed: (jobs: any[]) => {
        persisted = [...jobs];
      },
      executor: async () => {
        if (paperOut) {
          return { success: false, error: "Printer out of paper" };
        }
        return { success: true };
      },
    });

    const res = await queue.enqueue({
      kind: "order-slip",
      orderNumber: "QC-20261216-0042",
      payload: { orderNumber: "QC-20261216-0042" },
    });

    expect(res.success).toBe(false);
    expect(queue.getStatus().failedCount).toBe(1);
    expect(persisted).toHaveLength(1);

    // Refill thermal paper roll and retry
    paperOut = false;
    const retrySummary = await queue.retryFailed();
    expect(retrySummary).toEqual({ attempted: 1, succeeded: 1, remaining: 0 });
    expect(queue.getStatus().failedCount).toBe(0);
    expect(persisted).toHaveLength(0);
  });
});
