import type { Prisma } from "@prisma/client";
import { expect, it, vi } from "vitest";
import { applyProductStockChange } from "@/lib/inventory/ledger";
import { readLegacyRollbackRows, rollbackImportStock } from "@/lib/inventory/importRollback";

it("subtracts only the import deltaMilli after a sale", async () => {
  let stockMilli = 10000;
  const createMany = vi.fn();
  const tx = {
    $queryRaw: vi.fn(async (sql: TemplateStringsArray, input: string) => {
      if (!sql[0].includes("jsonb_to_recordset")) return [{ stockMilli }];
      const [change] = JSON.parse(input) as Array<{ productId: string; deltaMilli: number }>;
      const beforeMilli = stockMilli;
      stockMilli += change.deltaMilli;
      return [{ id: change.productId, beforeMilli }];
    }),
    product: {
      update: vi.fn(async ({ data }) => {
        stockMilli += data.stockMilli?.increment ?? 0;
        return { stockMilli };
      }),
    },
    stockMovement: { createMany },
  } as unknown as Prisma.TransactionClient;

  await applyProductStockChange(tx, "item-1", {
    target: 20000,
    type: "EXCEL_IMPORT",
    referenceId: "import-1",
    reason: "Test import",
  });
  stockMilli -= 3000;

  await rollbackImportStock(tx, [{
    productId: "item-1",
    deltaMilli: 10000,
    previous: { name: "Item", mrp: 500, price: 400, itemCode: null, barcode: null, isActive: true },
  }], "import-1");

  expect(stockMilli).toBe(7000);
  expect(createMany).toHaveBeenNthCalledWith(1, { data: [
    expect.objectContaining({ type: "EXCEL_IMPORT", deltaMilli: 10000, beforeMilli: 10000, afterMilli: 20000 }),
  ] });
  expect(createMany).toHaveBeenNthCalledWith(2, { data: [
    expect.objectContaining({ type: "IMPORT_ROLLBACK", deltaMilli: -10000, beforeMilli: 17000, afterMilli: 7000 }),
  ] });
});

it("computes deltas for legacy imports and rejects truncated snapshots", () => {
  const summary = { snapshots: [
    { productId: "item-1", action: "CREATED", previousStockQty: 0, newStockQty: 10 },
  ] };
  expect(readLegacyRollbackRows(summary, 1)).toEqual([
    { productId: "item-1", deltaMilli: 10000, previous: null },
  ]);
  expect(readLegacyRollbackRows(summary, 2)).toBeNull();
});
