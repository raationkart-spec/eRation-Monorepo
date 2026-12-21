import { describe, it, expect } from "vitest";
import {
  BillingError,
  computeChange,
  addTenderedNote,
  suggestChangeNotes,
  applyShortChange,
} from "@/lib/billing/cash";

describe("Billing Cash & Change Engine (lib/billing/cash.ts)", () => {
  describe("computeChange", () => {
    it("computes ₹153 change when customer gives ₹500 note for a ₹347 bill", () => {
      expect(computeChange({ payable: 34700, tendered: 50000 })).toEqual({
        payable: 34700,
        tendered: 50000,
        change: 15300,
      });
    });

    it("returns 0 change for exact payment", () => {
      expect(computeChange({ payable: 34700, tendered: 34700 })).toEqual({
        payable: 34700,
        tendered: 34700,
        change: 0,
      });
    });

    it("throws INSUFFICIENT_TENDERED when tendered < payable", () => {
      try {
        computeChange({ payable: 34700, tendered: 30000 });
        expect.fail("should have thrown");
      } catch (err) {
        expect(err).toBeInstanceOf(BillingError);
        expect((err as BillingError).code).toBe("INSUFFICIENT_TENDERED");
      }
    });

    it("rejects non-integer or negative amounts", () => {
      expect(() =>
        computeChange({ payable: -100, tendered: 500 }),
      ).toThrowError(BillingError);
      expect(() =>
        computeChange({ payable: 100.5, tendered: 500 }),
      ).toThrowError(BillingError);
    });
  });

  describe("addTenderedNote", () => {
    it("accumulates tapped notes in paise (₹500 + ₹100 = ₹600)", () => {
      let tendered = 0;
      tendered = addTenderedNote(tendered, 50000);
      expect(tendered).toBe(50000);
      tendered = addTenderedNote(tendered, 10000);
      expect(tendered).toBe(60000);
    });

    it("rejects non-positive note values", () => {
      try {
        addTenderedNote(0, 0);
        expect.fail("should have thrown");
      } catch (err) {
        expect(err).toBeInstanceOf(BillingError);
        expect((err as BillingError).code).toBe("INVALID_DENOMINATION");
      }
    });
  });

  describe("suggestChangeNotes", () => {
    it("breaks ₹153 change into 100 + 50 + 2 + 1", () => {
      expect(suggestChangeNotes(15300)).toEqual({
        notes: [
          { denom: 100, count: 1 },
          { denom: 50, count: 1 },
          { denom: 2, count: 1 },
          { denom: 1, count: 1 },
        ],
        remainder: 0,
      });
    });

    it("returns empty notes and 0 remainder for 0 change", () => {
      expect(suggestChangeNotes(0)).toEqual({
        notes: [],
        remainder: 0,
      });
    });

    it("respects limited drawer availability and falls back to smaller notes", () => {
      // No ₹100 notes in drawer; use 3×₹50 + 1×₹2 + 1×₹1
      const res = suggestChangeNotes(15300, undefined, {
        100: 0,
        50: 3,
        20: 5,
        10: 5,
        5: 5,
        2: 2,
        1: 5,
      });
      expect(res).toEqual({
        notes: [
          { denom: 50, count: 3 },
          { denom: 2, count: 1 },
          { denom: 1, count: 1 },
        ],
        remainder: 0,
      });
    });

    it("reports unfulfilled remainder when drawer lacks enough change", () => {
      const res = suggestChangeNotes(15300, undefined, {
        100: 1,
        50: 0,
        20: 2,
        10: 0,
        5: 1,
        2: 1,
        1: 0,
      });
      // 100*1 + 20*2 + 5*1 + 2*1 = 14700 -> remainder 600 paise (₹6)
      expect(res).toEqual({
        notes: [
          { denom: 100, count: 1 },
          { denom: 20, count: 2 },
          { denom: 5, count: 1 },
          { denom: 2, count: 1 },
        ],
        remainder: 600,
      });
    });

    it("handles sub-rupee remainder paise", () => {
      expect(suggestChangeNotes(15350)).toEqual({
        notes: [
          { denom: 100, count: 1 },
          { denom: 50, count: 1 },
          { denom: 2, count: 1 },
          { denom: 1, count: 1 },
        ],
        remainder: 50,
      });
    });

    it("sorts custom denominations descending", () => {
      expect(suggestChangeNotes(7000, [10, 50, 20])).toEqual({
        notes: [
          { denom: 50, count: 1 },
          { denom: 20, count: 1 },
        ],
        remainder: 0,
      });
    });
  });

  describe("applyShortChange", () => {
    it("returns write-off when giving ₹150 instead of ₹153 within ₹5 cap", () => {
      expect(
        applyShortChange({
          change: 15300,
          giveAmount: 15000,
          maxWriteOff: 500,
        }),
      ).toBe(300);
    });

    it("allows write-off equal to maxWriteOff", () => {
      expect(
        applyShortChange({
          change: 15300,
          giveAmount: 14800,
          maxWriteOff: 500,
        }),
      ).toBe(500);
    });

    it("throws WRITE_OFF_EXCEEDS_CAP when write-off is over cap", () => {
      try {
        applyShortChange({
          change: 15300,
          giveAmount: 14500,
          maxWriteOff: 500,
        });
        expect.fail("should have thrown");
      } catch (err) {
        expect(err).toBeInstanceOf(BillingError);
        expect((err as BillingError).code).toBe("WRITE_OFF_EXCEEDS_CAP");
      }
    });

    it("throws NEGATIVE_AMOUNT when giveAmount > change", () => {
      try {
        applyShortChange({
          change: 15300,
          giveAmount: 16000,
          maxWriteOff: 500,
        });
        expect.fail("should have thrown");
      } catch (err) {
        expect(err).toBeInstanceOf(BillingError);
        expect((err as BillingError).code).toBe("NEGATIVE_AMOUNT");
      }
    });
  });
});
