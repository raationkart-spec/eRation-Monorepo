import type { Prisma } from "@prisma/client";
import { expect, it, vi } from "vitest";
import { applyProductStockChange } from "@/lib/inventory/ledger";
import { readLegacyRollbackRows, rollbackImportStock } from "@/lib/inventory/importRollback";

it("subtracts only the import delta after a sale", async () => {
  let stockQty = 10;
  const createMany = vi.fn();
  const tx = {
    $queryRaw: vi.fn(async (sql: TemplateStringsArray, input: string) => {
      if (!sql[0].includes("jsonb_to_recordset")) return [{ stockQty }];
      const [change] = JSON.parse(input) as Array<{ productId: string; delta: number }>;
      const beforeQty = stockQty;
      stockQty += change.delta;
      return [{ id: change.productId, beforeQty }];
    }),
    product: {
      update: vi.fn(async ({ data }) => {
        stockQty += data.stockQty?.increment ?? 0;
        return { stockQty };
      }),
    },
    stockMovement: { createMany },
  } as unknown as Prisma.TransactionClient;

  await applyProductStockChange(tx, "item-1", {
    target: 20,
    type: "EXCEL_IMPORT",
    referenceId: "import-1",
    reason: "Test import",
  });
  stockQty -= 3;

  await rollbackImportStock(tx, [{
    productId: "item-1",
    delta: 10,
    previous: { name: "Item", mrp: 500, price: 400, itemCode: null, barcode: null, isActive: true },
  }], "import-1");

  expect(stockQty).toBe(7);
  expect(createMany).toHaveBeenNthCalledWith(1, { data: [
    expect.objectContaining({ type: "EXCEL_IMPORT", delta: 10, beforeQty: 10, afterQty: 20 }),
  ] });
  expect(createMany).toHaveBeenNthCalledWith(2, { data: [
    expect.objectContaining({ type: "IMPORT_ROLLBACK", delta: -10, beforeQty: 17, afterQty: 7 }),
  ] });
});

it("computes deltas for legacy imports and rejects truncated snapshots", () => {
  const summary = { snapshots: [
    { productId: "item-1", action: "CREATED", previousStockQty: 0, newStockQty: 10 },
  ] };
  expect(readLegacyRollbackRows(summary, 1)).toEqual([
    { productId: "item-1", delta: 10, previous: null },
  ]);
  expect(readLegacyRollbackRows(summary, 2)).toBeNull();
});
