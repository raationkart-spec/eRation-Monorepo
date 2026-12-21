import { describe, expect, it } from "vitest";
import {
  calculateEan13Checksum,
  generateInternalEan13,
  isValidEan13,
} from "@/lib/inventory/barcode";
import { computeAuditLineVariance } from "@/lib/stock-audit/service";
import { classifyExpiryBucket } from "@/lib/expiry/service";

describe("EAN-13 internal barcode generation & check digit", () => {
  it("computes valid GS1 Modulo-10 check digits", () => {
    expect(calculateEan13Checksum("200000000001")).toBe(5);
    expect(isValidEan13("2000000000015")).toBe(true);
    expect(isValidEan13("2000000000018")).toBe(false);
  });

  it("generates valid internal EAN-13 codes with prefix 200-299", () => {
    for (const prefix of [200, 250, 299]) {
      const code = generateInternalEan13(prefix, 123456789);
      expect(code).toHaveLength(13);
      expect(code.startsWith(String(prefix))).toBe(true);
      expect(isValidEan13(code)).toBe(true);
    }
  });
});

describe("Stock audit variance math", () => {
  it("computes positive, negative, and loose-qty variances at avgCost", () => {
    const loss = computeAuditLineVariance({
      systemQtyMilliAtCount: 10_000,
      countedQtyMilli: 8_000,
      avgCostPaise: 5_000, // ₹50/unit
    });
    expect(loss.deltaMilli).toBe(-2_000);
    expect(loss.variancePaise).toBe(-10_000);
    expect(loss.absVariancePaise).toBe(10_000);

    const looseGain = computeAuditLineVariance({
      systemQtyMilliAtCount: 1_000,
      countedQtyMilli: 1_375, // +0.375 kg
      avgCostPaise: 12_000, // ₹120/kg
    });
    expect(looseGain.deltaMilli).toBe(375);
    expect(looseGain.variancePaise).toBe(4_500); // ₹45.00
    expect(looseGain.absVariancePaise).toBe(4_500);
  });

  it("handles null avgCostPaise as 0", () => {
    const res = computeAuditLineVariance({
      systemQtyMilliAtCount: 5_000,
      countedQtyMilli: 4_000,
      avgCostPaise: null,
    });
    expect(res.deltaMilli).toBe(-1_000);
    expect(res.variancePaise).toBe(0);
    expect(res.absVariancePaise).toBe(0);
  });
});

describe("Expiry bucket classification", () => {
  it("classifies daysUntilExpiry into expired, le7d, le30d, le60d, or null", () => {
    expect(classifyExpiryBucket(-1)).toBe("expired");
    expect(classifyExpiryBucket(0)).toBe("le7d");
    expect(classifyExpiryBucket(7)).toBe("le7d");
    expect(classifyExpiryBucket(8)).toBe("le30d");
    expect(classifyExpiryBucket(30)).toBe("le30d");
    expect(classifyExpiryBucket(31)).toBe("le60d");
    expect(classifyExpiryBucket(60)).toBe("le60d");
    expect(classifyExpiryBucket(61)).toBeNull();
  });
});
