import { describe, it, expect, vi } from "vitest";
import { makeOrderNumber, generateOrderNumber, getStoreLocalDateString } from "@/lib/orderNumber";

describe("Order Number Generator", () => {
  describe("getStoreLocalDateString", () => {
    it("formats current date consistently in Asia/Kolkata timezone", () => {
      const date = new Date("2026-10-01T20:30:00Z"); // 02:00 AM Oct 2 in India (+05:30)
      const dateStr = getStoreLocalDateString(date);
      expect(dateStr).toBe("20261002");
    });
  });

  describe("makeOrderNumber (legacy formatter)", () => {
    it("formats order numbers with standard 4-digit padding", () => {
      const num = makeOrderNumber(1, "QC");
      expect(num).toMatch(/^QC-\d{8}-0001$/);
    });

    it("supports POS prefix", () => {
      const num = makeOrderNumber(42, "POS");
      expect(num).toMatch(/^POS-\d{8}-0042$/);
    });

    it("handles large sequence numbers exceeding 4 digits without clipping", () => {
      const num = makeOrderNumber(12345, "QC");
      expect(num).toMatch(/^QC-\d{8}-12345$/);
    });
  });

  describe("generateOrderNumber (fail-closed atomic sequence)", () => {
    it("atomically increments daily sequence via orderSequence.upsert", async () => {
      let currentVal = 0;
      const mockTx: any = {
        orderSequence: {
          upsert: vi.fn().mockImplementation(async ({ where, update, create }) => {
            currentVal += 1;
            return {
              prefix: where.prefix,
              currentVal,
              updatedAt: new Date(),
            };
          }),
        },
      };

      const order1 = await generateOrderNumber(mockTx, "POS");
      const order2 = await generateOrderNumber(mockTx, "POS");
      const order3 = await generateOrderNumber(mockTx, "POS");

      expect(order1).toMatch(/^POS-\d{8}-0001$/);
      expect(order2).toMatch(/^POS-\d{8}-0002$/);
      expect(order3).toMatch(/^POS-\d{8}-0003$/);

      expect(mockTx.orderSequence.upsert).toHaveBeenCalledTimes(3);
    });

    it("FAILS CLOSED: throws descriptive error if orderSequence model is missing", async () => {
      const emptyTx: any = {};
      await expect(generateOrderNumber(emptyTx, "POS")).rejects.toThrow(
        "OrderSequence model is missing from transaction client"
      );
    });

    it("FAILS CLOSED: propagates database error if sequence upsert rejects", async () => {
      const failingTx: any = {
        orderSequence: {
          upsert: vi.fn().mockRejectedValue(new Error("Database connection closed")),
        },
      };

      await expect(generateOrderNumber(failingTx, "QC")).rejects.toThrow(
        "Database connection closed"
      );
    });
  });
});
