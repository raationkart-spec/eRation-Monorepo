import { describe, it, expect, vi } from "vitest";
import { adjustProductStockAtomic } from "@/lib/inventory/ledger";
import { computeOnlineOrderRequestHash } from "@/lib/orders/idempotency";
import { generateOnlineOrderSlipHtml } from "@/lib/pos/receiptFormatter";

describe("Inventory StockMovement Ledger & Online Order Helpers", () => {
  function createMockTx(initialStock: number) {
    let stockQty = initialStock;
    const movements: any[] = [];
    const tx: any = {
      product: {
        findUnique: vi.fn(async () => ({
          id: "prod_1",
          name: "Amul Gold Milk",
          itemCode: "8901262010016",
          unit: "500ml",
          stockQty,
        })),
        update: vi.fn(async ({ data }: any) => {
          if (data.stockQty?.increment) stockQty += data.stockQty.increment;
          return { id: "prod_1", stockQty };
        }),
        updateMany: vi.fn(async ({ where, data }: any) => {
          const dec = data.stockQty?.decrement || 0;
          if (stockQty >= (where.stockQty?.gte ?? 0)) {
            stockQty -= dec;
            return { count: 1 };
          }
          return { count: 0 };
        }),
      },
      stockMovement: {
        createMany: vi.fn(async ({ data }: any) => {
          movements.push(...data);
          return { count: data.length };
        }),
      },
    };
    return { tx, getStock: () => stockQty, movements };
  }

  it("increments stock on RESTOCK_PURCHASE and records immutable ledger row", async () => {
    const { tx, getStock, movements } = createMockTx(10);
    const res = await adjustProductStockAtomic(tx, {
      productId: "prod_1",
      delta: 25,
      type: "RESTOCK_PURCHASE",
      reason: "Morning dairy delivery",
      actorId: "mgr_1",
    });

    expect(getStock()).toBe(35);
    expect(res.product.stockQty).toBe(35);
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({
      productId: "prod_1",
      delta: 25,
      beforeQty: 10,
      afterQty: 35,
      type: "RESTOCK_PURCHASE",
      actorId: "mgr_1",
    });
  });

  it("blocks DAMAGE_SHRINKAGE from driving stock below 0", async () => {
    const { tx, getStock, movements } = createMockTx(3);
    await expect(
      adjustProductStockAtomic(tx, {
        productId: "prod_1",
        delta: -5,
        type: "DAMAGE_SHRINKAGE",
        reason: "Broken packets",
        actorId: "admin_1",
      })
    ).rejects.toThrow("Cannot reduce");

    expect(getStock()).toBe(3);
    expect(movements).toHaveLength(0);
  });

  it("rejects empty reason and invalid direction", async () => {
    const { tx } = createMockTx(10);
    await expect(
      adjustProductStockAtomic(tx, {
        productId: "prod_1",
        delta: -2,
        type: "RESTOCK_PURCHASE",
        reason: "Bad direction",
      })
    ).rejects.toThrow("Restock quantity must be positive");

    await expect(
      adjustProductStockAtomic(tx, {
        productId: "prod_1",
        delta: 5,
        type: "MANUAL_ADJUSTMENT",
        reason: " ",
      })
    ).rejects.toThrow("reason is required");
  });

  it("produces identical SHA-256 hash for reordered or duplicate online cart lines", () => {
    const h1 = computeOnlineOrderRequestHash({
      items: [
        { productId: "p_b", quantity: 1 },
        { productId: "p_a", quantity: 2 },
        { productId: "p_b", quantity: 1 },
      ],
      customerPhone: "+91 98765 43210",
      pincode: "734001",
      paymentMethod: "COD",
      channel: "ONLINE_MOBILE",
    });

    const h2 = computeOnlineOrderRequestHash({
      items: [
        { productId: "p_a", quantity: 2 },
        { productId: "p_b", quantity: 2 },
      ],
      customerPhone: "9876543210",
      pincode: "734001",
      paymentMethod: "cod",
      channel: "ONLINE_MOBILE",
    });

    expect(h1).toBe(h2);
  });

  it("escapes XSS payloads in 80mm RETSOL online order packing slips", () => {
    const html = generateOnlineOrderSlipHtml(
      {
        orderNumber: "QC-20261216-0001",
        channel: "ONLINE_MOBILE",
        customerName: '<script>alert("xss")</script>Rohan',
        customerPhone: "9876543210",
        addressLine: "Hill Cart Road, Siliguri - 734001",
        paymentMethod: "COD",
        subtotal: 12000,
        deliveryFee: 3900,
        platformFee: 200,
        total: 16100,
        createdAt: "2026-12-16T07:00:00.000Z",
        items: [
          {
            name: "<b>Amul Butter</b>",
            unit: "100g",
            quantity: 2,
            price: 6000,
            subtotal: 12000,
            itemCode: "AMUL100",
          },
        ],
      },
      "80mm"
    );

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;Rohan");
    expect(html).toContain("ONLINE ORDER PACKING SLIP");
    expect(html).toContain("COLLECT ON DELIVERY (COD)");
    expect(html).toContain("size: 80mm auto");
  });
});
