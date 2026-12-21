import { describe, expect, it } from "vitest";
import { divRound, lineAmounts, netUnitRate, weightedAvgCost } from "@/lib/purchasing/cost";
import { ean13CheckDigit, internalEan13, isValidEan13 } from "@/lib/inventory/ean13";

describe("avgCost math", () => {
  it("weights old and new stock", () => {
    // 10 units @ ₹100 + 10 units @ ₹120 => ₹110
    expect(weightedAvgCost({ oldQtyMilli: 10_000, oldAvg: 10_000, qtyMilli: 10_000, freeQtyMilli: 0, lineTotal: 120_000 })).toBe(11_000);
  });
  it("free quantity enters at zero cost", () => {
    // 10 @ 100 on hand; buy 10 @ 100 + 10 free => value 2000 / 30 units = 66.67
    expect(weightedAvgCost({ oldQtyMilli: 10_000, oldAvg: 10_000, qtyMilli: 10_000, freeQtyMilli: 10_000, lineTotal: 100_000 })).toBe(6_667);
  });
  it("uses the new rate when old stock is zero or negative", () => {
    expect(weightedAvgCost({ oldQtyMilli: 0, oldAvg: 9_000, qtyMilli: 4_000, freeQtyMilli: 0, lineTotal: 52_000 })).toBe(13_000);
    expect(weightedAvgCost({ oldQtyMilli: -7_000, oldAvg: 9_000, qtyMilli: 4_000, freeQtyMilli: 0, lineTotal: 52_000 })).toBe(13_000);
  });
  it("treats missing old cost as the new rate", () => {
    expect(weightedAvgCost({ oldQtyMilli: 5_000, oldAvg: null, qtyMilli: 5_000, freeQtyMilli: 0, lineTotal: 50_000 })).toBe(10_000);
  });
  it("rounds half-up in integer paise", () => {
    // (1 unit @ 1.00 + 1 unit @ 1.01) / 2 = 1.005 -> 101 paise (half up)
    expect(weightedAvgCost({ oldQtyMilli: 1_000, oldAvg: 100, qtyMilli: 1_000, freeQtyMilli: 0, lineTotal: 101 })).toBe(101);
    expect(divRound(5n, 2n)).toBe(3n);
    expect(divRound(4n, 3n)).toBe(1n);
  });
  it("handles fractional quantities exactly", () => {
    expect(lineAmounts({ qtyMilli: 250, rate: 8_000, discountBp: 0 }).lineTotal).toBe(2_000); // 250 g @ ₹80/kg
    expect(netUnitRate(2_000, 250)).toBe(8_000);
  });
  it("applies line discount in basis points", () => {
    expect(lineAmounts({ qtyMilli: 3_000, rate: 1_050, discountBp: 1_250 })).toEqual({ gross: 3_150, discount: 394, lineTotal: 2_756 });
  });
});

describe("EAN-13", () => {
  it("computes the check digit", () => {
    expect(ean13CheckDigit("400638133393")).toBe(1); // 4006381333931
    expect(isValidEan13("4006381333931")).toBe(true);
    expect(isValidEan13("4006381333932")).toBe(false);
    expect(isValidEan13("123")).toBe(false);
  });
  it("generates internal codes with prefix 200-299 and a valid digit", () => {
    for (const [serial, prefix] of [[0, 200], [1, 200], [123456789, 250], [999999999, 299]] as const) {
      const code = internalEan13(serial, prefix);
      expect(code).toHaveLength(13);
      expect(Number(code.slice(0, 3))).toBe(prefix);
      expect(isValidEan13(code)).toBe(true);
    }
    expect(() => internalEan13(1, 199)).toThrow();
    expect(() => internalEan13(1, 300)).toThrow();
  });
});
