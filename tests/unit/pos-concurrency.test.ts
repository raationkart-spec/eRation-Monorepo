import { describe, it, expect, vi } from "vitest";
import {
  aggregateItemRequests,
  deductInventoryAtomic,
  restoreInventoryAtomic,
  InsufficientStockError,
  isRetryableDatabaseError,
  runWithTransactionRetry,
} from "@/lib/inventory/concurrency";

describe("Shared Inventory Concurrency & Atomic Deduction Engine", () => {
  describe("aggregateItemRequests", () => {
    it("aggregates duplicate product requests and sorts by productId ascending", () => {
      const input = [
        { productId: "prod_z", quantity: 2 },
        { productId: "prod_a", quantity: 3 },
        { productId: "prod_z", quantity: 1 },
      ];

      const result = aggregateItemRequests(input);

      expect(result).toEqual([
        { productId: "prod_a", qtyMilli: 3000 },
        { productId: "prod_z", qtyMilli: 3000 },
      ]);
    });

    it("rejects non-positive quantities or non-integer values", () => {
      expect(() => aggregateItemRequests([{ productId: "p1", quantity: 0 }])).toThrow(
        "must be a positive integer"
      );
      expect(() => aggregateItemRequests([{ productId: "p1", quantity: -5 }])).toThrow(
        "must be a positive integer"
      );
      expect(() => aggregateItemRequests([{ productId: "p1", quantity: 1.5 }])).toThrow(
        "must be a positive integer"
      );
      expect(() => aggregateItemRequests([{ productId: "p1", quantity: NaN }])).toThrow(
        "must be a positive integer"
      );
    });

    it("rejects empty item arrays or invalid product IDs", () => {
      expect(() => aggregateItemRequests([])).toThrow("Order must contain at least one item");
      expect(() => aggregateItemRequests([{ productId: "", quantity: 1 }])).toThrow(
        "Invalid product ID"
      );
      expect(() => aggregateItemRequests([{ productId: "   ", quantity: 1 }])).toThrow(
        "Invalid product ID"
      );
    });
  });

  describe("deductInventoryAtomic", () => {
    it("batch-fetches catalog rows once and decrements stock conditionally", async () => {
      const mockApple = {
        id: "prod_apple",
        name: "Apples",
        unit: "1 kg",
        emoji: "🍎",
        imageUrl: null,
        price: 12000,
        mrp: 15000,
        stockMilli: 10000,
        isActive: true,
        categorySlug: "fruits",
      };

      const mockBanana = {
        id: "prod_banana",
        name: "Bananas",
        unit: "1 dozen",
        emoji: "🍌",
        imageUrl: null,
        price: 6000,
        mrp: 7000,
        stockMilli: 8000,
        isActive: true,
        categorySlug: "fruits",
      };

      const mockTx: any = {
        product: {
          findMany: vi.fn().mockResolvedValue([mockApple, mockBanana]),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findUniqueOrThrow: vi.fn()
            .mockResolvedValueOnce({ stockMilli: 7000 })
            .mockResolvedValueOnce({ stockMilli: 6000 }),
        },
      };

      const res = await deductInventoryAtomic(mockTx, [
        { productId: "prod_banana", quantity: 2 },
        { productId: "prod_apple", quantity: 3 },
      ]);

      // Exactly ONE batch fetch for all products
      expect(mockTx.product.findMany).toHaveBeenCalledTimes(1);
      expect(mockTx.product.findMany).toHaveBeenCalledWith({
        where: { id: { in: ["prod_apple", "prod_banana"] } },
        select: expect.any(Object),
      });

      // Updates were executed in sorted order: prod_apple first, then prod_banana
      expect(mockTx.product.updateMany).toHaveBeenCalledTimes(2);
      expect(mockTx.product.updateMany.mock.calls[0][0]).toEqual({
        where: { id: "prod_apple", stockMilli: { gte: 3000 } },
        data: { stockMilli: { decrement: 3000 } },
      });
      expect(mockTx.product.updateMany.mock.calls[1][0]).toEqual({
        where: { id: "prod_banana", stockMilli: { gte: 2000 } },
        data: { stockMilli: { decrement: 2000 } },
      });

      // Returns map of catalog products so callers don't make duplicate queries
      expect(res.products.get("prod_apple")?.price).toBe(12000);
      expect(res.products.get("prod_banana")?.price).toBe(6000);
    });

    it("throws InsufficientStockError when requested quantity exceeds available stock", async () => {
      const mockMilk = {
        id: "prod_milk",
        name: "Milk",
        unit: "500 ml",
        emoji: "🥛",
        imageUrl: null,
        price: 3000,
        mrp: 3000,
        stockMilli: 1000,
        isActive: true,
        categorySlug: "dairy",
      };

      const mockTx: any = {
        product: {
          findMany: vi.fn().mockResolvedValue([mockMilk]),
          updateMany: vi.fn(),
        },
      };

      await expect(
        deductInventoryAtomic(mockTx, [{ productId: "prod_milk", quantity: 3 }])
      ).rejects.toThrow(InsufficientStockError);

      expect(mockTx.product.updateMany).not.toHaveBeenCalled();
    });

    it("throws InsufficientStockError if concurrent race reduced stock between find and updateMany", async () => {
      const mockBread = {
        id: "prod_bread",
        name: "Bread",
        unit: "400 g",
        emoji: "🍞",
        imageUrl: null,
        price: 4000,
        mrp: 4500,
        stockMilli: 2000,
        isActive: true,
        categorySlug: "bakery",
      };

      const mockTx: any = {
        product: {
          findMany: vi.fn().mockResolvedValue([mockBread]),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }), // Conditional decrement failed!
          findUnique: vi.fn().mockResolvedValue({ ...mockBread, stockMilli: 0 }),
        },
      };

      await expect(
        deductInventoryAtomic(mockTx, [{ productId: "prod_bread", quantity: 2 }])
      ).rejects.toThrow(InsufficientStockError);
    });

    it("rejects inactive or missing products", async () => {
      const mockInactive = {
        id: "prod_inactive",
        name: "Inactive Item",
        unit: "1 pc",
        emoji: null,
        imageUrl: null,
        price: 1000,
        mrp: 1000,
        stockMilli: 50000,
        isActive: false,
        categorySlug: "misc",
      };

      const mockTx1: any = {
        product: {
          findMany: vi.fn().mockResolvedValue([mockInactive]),
        },
      };

      await expect(
        deductInventoryAtomic(mockTx1, [{ productId: "prod_inactive", quantity: 1 }])
      ).rejects.toThrow('Product "Inactive Item" is currently inactive');

      const mockTx2: any = {
        product: {
          findMany: vi.fn().mockResolvedValue([]), // missing
        },
      };

      await expect(
        deductInventoryAtomic(mockTx2, [{ productId: "prod_ghost", quantity: 1 }])
      ).rejects.toThrow('Product "prod_ghost" is not available in our catalog');
    });
  });

  describe("restoreInventoryAtomic", () => {
    it("increments product stock by the specified quantity in sorted order", async () => {
      const mockTx: any = {
        product: {
          update: vi.fn().mockResolvedValue({}),
        },
      };

      await restoreInventoryAtomic(mockTx, [
        { productId: "prod_b", quantity: 2 },
        { productId: "prod_a", quantity: 3 },
      ]);

      expect(mockTx.product.update).toHaveBeenCalledTimes(2);
      expect(mockTx.product.update.mock.calls[0][0]).toEqual({
        where: { id: "prod_a" },
        data: { stockMilli: { increment: 3000 } },
      });
      expect(mockTx.product.update.mock.calls[1][0]).toEqual({
        where: { id: "prod_b" },
        data: { stockMilli: { increment: 2000 } },
      });
    });
  });

  describe("Retryable PostgreSQL Error Detection & runWithTransactionRetry", () => {
    it("detects PostgreSQL 40P01 deadlock and 40001 serialization errors", () => {
      expect(isRetryableDatabaseError({ code: "40P01" })).toBe(true);
      expect(isRetryableDatabaseError({ code: "40001" })).toBe(true);
      expect(isRetryableDatabaseError({ code: "P2034" })).toBe(true);
      expect(isRetryableDatabaseError({ message: "deadlock detected in transaction" })).toBe(true);
      expect(isRetryableDatabaseError({ message: "could not serialize access due to concurrent update" })).toBe(true);
      expect(isRetryableDatabaseError({ code: "P2002" })).toBe(false); // Unique constraint is not deadlock
      expect(isRetryableDatabaseError(new Error("Generic failure"))).toBe(false);
    });

    it("retries on retryable errors and succeeds when transient conflict resolves", async () => {
      let attempts = 0;
      const operation = vi.fn().mockImplementation(async () => {
        attempts++;
        if (attempts < 3) {
          const err: any = new Error("deadlock detected");
          err.code = "40P01";
          throw err;
        }
        return "SUCCESS";
      });

      const result = await runWithTransactionRetry(operation, 3, 5);
      expect(result).toBe("SUCCESS");
      expect(attempts).toBe(3);
    });

    it("throws cleanly when retries are exhausted", async () => {
      const operation = vi.fn().mockImplementation(async () => {
        const err: any = new Error("deadlock detected");
        err.code = "40P01";
        throw err;
      });

      await expect(runWithTransactionRetry(operation, 2, 5)).rejects.toThrow("deadlock detected");
      expect(operation).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
    });
  });
});
