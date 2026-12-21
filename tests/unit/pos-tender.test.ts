import { describe, expect, it } from "vitest";
import { initialTender, tenderReducer, tenderTotals } from "@/components/pos/tender";

describe("POS tender reducer", () => {
  it("starts with empty cash and adds repeated note and coin taps", () => {
    const initial = initialTender(34700);
    expect(tenderTotals(initial, 34700, 500).valid).toBe(false);
    const note = tenderReducer(initial, { type: "note", amount: 50000 });
    const coin = tenderReducer(note, { type: "note", amount: 200 });
    expect(coin.received).toBe(50200);
    expect(tenderTotals(note, 34700, 500)).toEqual({ remaining: 0, change: 15300, writeOff: 0, valid: true });
  });

  it("computes the unpaid amount separately from cash tendered", () => {
    let state = tenderReducer(initialTender(62000), { type: "split" });
    state = tenderReducer(state, { type: "amount", method: "CASH", amount: 50000 });
    state = tenderReducer(state, { type: "note", amount: 50000 });
    expect(tenderTotals(state, 62000, 500).remaining).toBe(12000);
    state = tenderReducer(state, { type: "amount", method: "UPI", amount: 12000 });
    expect(tenderTotals(state, 62000, 500).valid).toBe(true);
  });

  it("applies only permitted short change and clears it when tender changes", () => {
    const cash = tenderReducer(initialTender(34700), { type: "received", amount: 50000 });
    const adjusted = tenderReducer(cash, { type: "give", amount: 15000 });
    expect(tenderTotals(adjusted, 34700, 500).writeOff).toBe(300);
    expect(tenderTotals(adjusted, 34700, 200).valid).toBe(false);
    expect(tenderReducer(adjusted, { type: "note", amount: 100 }).give).toBeNull();
  });
});
