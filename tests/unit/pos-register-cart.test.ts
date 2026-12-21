import { describe, expect, it } from "vitest";
import { blankBill, lineRate, posCartReducer, type Cart, type CartLine, type PosProduct } from "@/components/pos/usePosCart";

const product: PosProduct = {
  id: "rice", name: "Rice", slug: "rice", mrp: 12000, price: 10000, stockMilli: 40_000,
  qtyStepMilli: 5, isLoose: true, trackBatch: false, uom: "KG", unit: "kg", emoji: null,
  barcode: null, itemCode: "11001", categorySlug: "grains", sortOrder: 0, barcodes: [],
};
const rice: CartLine = { id: "rice", product, qtyMilli: 375 };
const initial: Cart = { active: blankBill("attempt-one"), held: [], loaded: true };

describe("POS cart reducer", () => {
  it("merges exact loose quantities and removes a zero line", () => {
    const first = posCartReducer(initial, { type: "add", line: rice });
    const second = posCartReducer(first, { type: "add", line: { ...rice, qtyMilli: 250 } });
    expect(first.active.lines[0].qtyMilli).toBe(375);
    expect(second.active.lines[0].qtyMilli).toBe(625);
    expect(posCartReducer(second, { type: "line", id: rice.id, patch: { qtyMilli: 0 } }).active.lines).toEqual([]);
  });

  it("keeps separate batches and barcode packs with a capped pack rate", () => {
    const next = posCartReducer(posCartReducer(initial, { type: "add", line: rice }), {
      type: "add", line: { ...rice, id: "rice:pack:lot", batch: { id: "lot", batchNo: "A", qtyMilli: 8000, mrp: 10000, expiryDate: null },
        barcode: { id: "pack", code: "BOX", unitMultiplierMilli: 2000, priceOverride: 25000 }, qtyMilli: 2000 },
    });
    expect(next.active.lines).toHaveLength(2);
    expect(lineRate(next.active.lines[1])).toEqual({ mrp: 10000, unitPrice: 10000, pricePerQtyMilli: 1000 });
  });

  it("retains every held bill, attached customer, discounts and attempt key across recall", () => {
    let state = posCartReducer(initial, { type: "add", line: rice });
    state = posCartReducer(state, { type: "line", id: rice.id, patch: { lineDiscount: { type: "FLAT", amount: 120 } } });
    state = posCartReducer(state, { type: "discount", discount: { type: "PCT", bps: 300 } });
    state = posCartReducer(state, { type: "customer", customer: { id: "party", name: "Customer", phone: null, balance: 0, creditLimit: null } });
    const original = state.active;
    state = posCartReducer(state, { type: "hold", nextId: "attempt-two" });
    state = posCartReducer(state, { type: "add", line: rice });
    state = posCartReducer(state, { type: "hold", nextId: "attempt-three" });
    expect(state.held).toHaveLength(2);
    state = posCartReducer(JSON.parse(JSON.stringify(state)), { type: "recall", id: "attempt-one" });
    expect(state.active).toEqual(original);
    state = posCartReducer(state, { type: "complete", nextId: "attempt-four" });
    expect(state.active).toEqual(blankBill("attempt-four"));
    expect(state.held.map(bill => bill.id)).toEqual(["attempt-two"]);
  });
});
