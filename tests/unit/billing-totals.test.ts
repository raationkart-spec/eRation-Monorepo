import { describe, it, expect } from "vitest";
import {
  BillingError,
  computeLine,
  computeBill,
  refundForReturnedQty,
  type ComputeBillInput,
} from "@/lib/billing/totals";

describe("Billing Totals Engine (lib/billing/totals.ts)", () => {
  describe("computeLine", () => {
    it("computes loose weight 0.375 kg at ₹48/kg exactly", () => {
      expect(computeLine({ unitPrice: 4800, qtyMilli: 375 })).toEqual({
        gross: 1800,
        lineDiscount: 0,
        net: 1800,
      });
    });

    it("rounds half-up to the nearest paisa", () => {
      // 4700 * 375 / 1000 = 1762.5 -> 1763
      expect(computeLine({ unitPrice: 4700, qtyMilli: 375 })).toEqual({
        gross: 1763,
        lineDiscount: 0,
        net: 1763,
      });

      // 1500 * 125 / 1000 = 187.5 -> 188
      expect(computeLine({ unitPrice: 1500, qtyMilli: 125 })).toEqual({
        gross: 188,
        lineDiscount: 0,
        net: 188,
      });

      // 1000 * 333 / 1000 = 333
      expect(computeLine({ unitPrice: 1000, qtyMilli: 333 })).toEqual({
        gross: 333,
        lineDiscount: 0,
        net: 333,
      });
    });

    it("applies percentage (bps) and flat line discounts", () => {
      // 10000 gross, 12.50% (1250 bps) = 1250 -> net 8750
      expect(
        computeLine({
          unitPrice: 10000,
          qtyMilli: 1000,
          lineDiscount: { type: "PCT", bps: 1250 },
        }),
      ).toEqual({
        gross: 10000,
        lineDiscount: 1250,
        net: 8750,
      });

      // 505 paise * 3333 bps (33.33%) = 168.3165 -> 168
      expect(
        computeLine({
          unitPrice: 505,
          qtyMilli: 1000,
          lineDiscount: { type: "PCT", bps: 3333 },
        }),
      ).toEqual({
        gross: 505,
        lineDiscount: 168,
        net: 337,
      });

      // Flat discount
      expect(
        computeLine({
          unitPrice: 2500,
          qtyMilli: 2000,
          lineDiscount: { type: "FLAT", amount: 350 },
        }),
      ).toEqual({
        gross: 5000,
        lineDiscount: 350,
        net: 4650,
      });
    });
  });

  describe("computeBill — 22 hand-computed golden bills", () => {
    interface GoldenCase {
      name: string;
      input: ComputeBillInput;
      expected: {
        subtotal: number;
        lineDiscountTotal: number;
        billDiscount: number;
        roundOff: number;
        payable: number;
        mrpSavings: number;
        lineBillDiscounts?: number[];
        lineNets?: number[];
      };
    }

    const goldenBills: GoldenCase[] = [
      {
        name: "01. Single unit item at MRP, no discount, NONE",
        input: {
          lines: [{ mrp: 10000, unitPrice: 10000, qtyMilli: 1000 }],
          roundOffMode: "NONE",
        },
        expected: {
          subtotal: 10000,
          lineDiscountTotal: 0,
          billDiscount: 0,
          roundOff: 0,
          payable: 10000,
          mrpSavings: 0,
        },
      },
      {
        name: "02. Loose item 0.375 kg × ₹48/kg (MRP ₹55/kg)",
        input: {
          lines: [{ mrp: 5500, unitPrice: 4800, qtyMilli: 375 }],
          roundOffMode: "NONE",
        },
        expected: {
          subtotal: 1800,
          lineDiscountTotal: 0,
          billDiscount: 0,
          roundOff: 0,
          payable: 1800,
          mrpSavings: 263, // mrpGross = roundHalfUp(5500*375/1000) = 2063; 2063 - 1800 = 263
        },
      },
      {
        name: "03. Loose item 0.375 kg × ₹47/kg (half-up .5 paisa)",
        input: {
          lines: [{ mrp: 5000, unitPrice: 4700, qtyMilli: 375 }],
          roundOffMode: "NONE",
        },
        expected: {
          subtotal: 1763,
          lineDiscountTotal: 0,
          billDiscount: 0,
          roundOff: 0,
          payable: 1763,
          mrpSavings: 112, // 1875 - 1763
        },
      },
      {
        name: "04. Line flat discount on single item",
        input: {
          lines: [
            {
              mrp: 5000,
              unitPrice: 4500,
              qtyMilli: 2000,
              lineDiscount: { type: "FLAT", amount: 500 },
            },
          ],
          roundOffMode: "NONE",
        },
        expected: {
          subtotal: 9000,
          lineDiscountTotal: 500,
          billDiscount: 0,
          roundOff: 0,
          payable: 8500,
          mrpSavings: 1500, // 10000 - 8500
        },
      },
      {
        name: "05. Line percentage discount (10% = 1000 bps)",
        input: {
          lines: [
            {
              mrp: 12000,
              unitPrice: 10000,
              qtyMilli: 1500,
              lineDiscount: { type: "PCT", bps: 1000 },
            },
          ],
          roundOffMode: "NONE",
        },
        expected: {
          subtotal: 15000,
          lineDiscountTotal: 1500,
          billDiscount: 0,
          roundOff: 0,
          payable: 13500,
          mrpSavings: 4500, // 18000 - 13500
        },
      },
      {
        name: "06. Mixed line discounts (FLAT + PCT + none)",
        input: {
          lines: [
            {
              mrp: 4000,
              unitPrice: 3600,
              qtyMilli: 1000,
              lineDiscount: { type: "FLAT", amount: 200 },
            },
            {
              mrp: 8000,
              unitPrice: 7500,
              qtyMilli: 1000,
              lineDiscount: { type: "PCT", bps: 500 }, // 375
            },
            {
              mrp: 2500,
              unitPrice: 2500,
              qtyMilli: 1000,
            },
          ],
          roundOffMode: "NONE",
        },
        expected: {
          subtotal: 13600, // 3600 + 7500 + 2500
          lineDiscountTotal: 575, // 200 + 375
          billDiscount: 0,
          roundOff: 0,
          payable: 13025,
          mrpSavings: 1475, // 14500 - 13025
        },
      },
      {
        name: "07. Bill flat discount apportioned across 3 equal lines (1000 paise -> 334, 333, 333)",
        input: {
          lines: [
            { mrp: 10000, unitPrice: 10000, qtyMilli: 1000 },
            { mrp: 10000, unitPrice: 10000, qtyMilli: 1000 },
            { mrp: 10000, unitPrice: 10000, qtyMilli: 1000 },
          ],
          billDiscount: { type: "FLAT", amount: 1000 },
          roundOffMode: "NONE",
        },
        expected: {
          subtotal: 30000,
          lineDiscountTotal: 0,
          billDiscount: 1000,
          roundOff: 0,
          payable: 29000,
          mrpSavings: 1000,
          lineBillDiscounts: [334, 333, 333],
          lineNets: [9666, 9667, 9667],
        },
      },
      {
        name: "08. Bill flat discount apportioned across 3 unequal lines (largest remainder)",
        input: {
          lines: [
            { mrp: 1000, unitPrice: 1000, qtyMilli: 1000 }, // 1000/6000 * 100 = 16.666... -> 17
            { mrp: 2000, unitPrice: 2000, qtyMilli: 1000 }, // 2000/6000 * 100 = 33.333... -> 33
            { mrp: 3000, unitPrice: 3000, qtyMilli: 1000 }, // 3000/6000 * 100 = 50.000 -> 50
          ],
          billDiscount: { type: "FLAT", amount: 100 },
          roundOffMode: "NONE",
        },
        expected: {
          subtotal: 6000,
          lineDiscountTotal: 0,
          billDiscount: 100,
          roundOff: 0,
          payable: 5900,
          mrpSavings: 100,
          lineBillDiscounts: [17, 33, 50],
          lineNets: [983, 1967, 2950],
        },
      },
      {
        name: "09. Bill percentage discount (15% = 1500 bps) after line discount",
        input: {
          lines: [
            {
              mrp: 10000,
              unitPrice: 10000,
              qtyMilli: 1000,
              lineDiscount: { type: "FLAT", amount: 2000 }, // net 8000
            },
            {
              mrp: 4000,
              unitPrice: 4000,
              qtyMilli: 1000, // net 4000
            },
          ],
          billDiscount: { type: "PCT", bps: 1500 }, // 15% of 12000 = 1800
          roundOffMode: "NONE",
        },
        expected: {
          subtotal: 14000,
          lineDiscountTotal: 2000,
          billDiscount: 1800,
          roundOff: 0,
          payable: 10200,
          mrpSavings: 3800,
          lineBillDiscounts: [1200, 600],
          lineNets: [6800, 3400],
        },
      },
      {
        name: "10. Round-off NEAREST_RUPEE: .50 rounds UP (+50)",
        input: {
          lines: [{ mrp: 10000, unitPrice: 10050, qtyMilli: 1000 }],
          roundOffMode: "NEAREST_RUPEE",
        },
        expected: {
          subtotal: 10050,
          lineDiscountTotal: 0,
          billDiscount: 0,
          roundOff: 50,
          payable: 10100,
          mrpSavings: 0, // 10000 - 10100 = -100 -> floored at 0
        },
      },
      {
        name: "11. Round-off NEAREST_RUPEE: .73 rounds UP (+27)",
        input: {
          lines: [{ mrp: 12000, unitPrice: 10073, qtyMilli: 1000 }],
          roundOffMode: "NEAREST_RUPEE",
        },
        expected: {
          subtotal: 10073,
          lineDiscountTotal: 0,
          billDiscount: 0,
          roundOff: 27,
          payable: 10100,
          mrpSavings: 1900,
        },
      },
      {
        name: "12. Round-off NEAREST_RUPEE: .49 rounds DOWN (-49)",
        input: {
          lines: [{ mrp: 12000, unitPrice: 10049, qtyMilli: 1000 }],
          roundOffMode: "NEAREST_RUPEE",
        },
        expected: {
          subtotal: 10049,
          lineDiscountTotal: 0,
          billDiscount: 0,
          roundOff: -49,
          payable: 10000,
          mrpSavings: 2000,
        },
      },
      {
        name: "13. Round-off NEAREST_RUPEE: exact rupee (.00 -> 0)",
        input: {
          lines: [{ mrp: 10000, unitPrice: 9900, qtyMilli: 1000 }],
          roundOffMode: "NEAREST_RUPEE",
        },
        expected: {
          subtotal: 9900,
          lineDiscountTotal: 0,
          billDiscount: 0,
          roundOff: 0,
          payable: 9900,
          mrpSavings: 100,
        },
      },
      {
        name: "14. Round-off DOWN_RUPEE: .99 rounds DOWN (-99)",
        input: {
          lines: [{ mrp: 11000, unitPrice: 10099, qtyMilli: 1000 }],
          roundOffMode: "DOWN_RUPEE",
        },
        expected: {
          subtotal: 10099,
          lineDiscountTotal: 0,
          billDiscount: 0,
          roundOff: -99,
          payable: 10000,
          mrpSavings: 1000,
        },
      },
      {
        name: "15. Round-off NONE preserves exact paise (.99 -> 0)",
        input: {
          lines: [{ mrp: 11000, unitPrice: 10099, qtyMilli: 1000 }],
          roundOffMode: "NONE",
        },
        expected: {
          subtotal: 10099,
          lineDiscountTotal: 0,
          billDiscount: 0,
          roundOff: 0,
          payable: 10099,
          mrpSavings: 901,
        },
      },
      {
        name: "16. Kirana basket: loose dal + atta + oil + biscuits with line & bill discounts + NEAREST_RUPEE",
        input: {
          lines: [
            // 0.375 kg dal @ ₹140/kg (MRP ₹160/kg) = 5250, MRP 6000
            { mrp: 16000, unitPrice: 14000, qtyMilli: 375 },
            // 5 kg atta @ ₹42/kg (MRP ₹48/kg) = 21000, MRP 24000, 5% line disc = 1050 -> 19950
            {
              mrp: 4800,
              unitPrice: 4200,
              qtyMilli: 5000,
              lineDiscount: { type: "PCT", bps: 500 },
            },
            // 1 L oil @ ₹155 (MRP ₹175) = 15500, MRP 17500
            { mrp: 17500, unitPrice: 15500, qtyMilli: 1000 },
            // 2 packs biscuits @ ₹20 (MRP ₹20) = 4000, MRP 4000, ₹2 flat disc = 200 -> 3800
            {
              mrp: 2000,
              unitPrice: 2000,
              qtyMilli: 2000,
              lineDiscount: { type: "FLAT", amount: 200 },
            },
          ],
          // subtotal = 5250 + 21000 + 15500 + 4000 = 45750
          // lineDisc = 1050 + 200 = 1250 -> netAfterLine = 44500
          // billDiscount 2% (200 bps) of 44500 = 890 -> netTotal = 43610
          // NEAREST_RUPEE: .10 -> roundOff -10 -> payable = 43600
          // totalMrp = 6000 + 24000 + 17500 + 4000 = 51500 -> mrpSavings = 51500 - 43600 = 7900
          billDiscount: { type: "PCT", bps: 200 },
          roundOffMode: "NEAREST_RUPEE",
        },
        expected: {
          subtotal: 45750,
          lineDiscountTotal: 1250,
          billDiscount: 890,
          roundOff: -10,
          payable: 43600,
          mrpSavings: 7900,
        },
      },
      {
        name: "17. 100% bill discount results in 0 payable",
        input: {
          lines: [
            { mrp: 5000, unitPrice: 4500, qtyMilli: 1000 },
            { mrp: 3000, unitPrice: 2500, qtyMilli: 1000 },
          ],
          billDiscount: { type: "PCT", bps: 10000 },
          roundOffMode: "NEAREST_RUPEE",
        },
        expected: {
          subtotal: 7000,
          lineDiscountTotal: 0,
          billDiscount: 7000,
          roundOff: 0,
          payable: 0,
          mrpSavings: 8000,
          lineBillDiscounts: [4500, 2500],
          lineNets: [0, 0],
        },
      },
      {
        name: "18. Free promotional item (unitPrice 0, mrp 2000)",
        input: {
          lines: [{ mrp: 2000, unitPrice: 0, qtyMilli: 1000 }],
          roundOffMode: "NEAREST_RUPEE",
        },
        expected: {
          subtotal: 0,
          lineDiscountTotal: 0,
          billDiscount: 0,
          roundOff: 0,
          payable: 0,
          mrpSavings: 2000,
        },
      },
      {
        name: "19. MRP savings floored at 0 when round-off pushes payable above MRP",
        input: {
          lines: [{ mrp: 150, unitPrice: 150, qtyMilli: 1000 }],
          roundOffMode: "NEAREST_RUPEE",
        },
        expected: {
          subtotal: 150,
          lineDiscountTotal: 0,
          billDiscount: 0,
          roundOff: 50,
          payable: 200,
          mrpSavings: 0,
        },
      },
      {
        name: "20. 3 lines with 0-net line + 2 active lines and flat bill discount",
        input: {
          lines: [
            { mrp: 1000, unitPrice: 1000, qtyMilli: 1000, lineDiscount: { type: "PCT", bps: 10000 } }, // net 0
            { mrp: 3000, unitPrice: 3000, qtyMilli: 1000 }, // net 3000
            { mrp: 7000, unitPrice: 7000, qtyMilli: 1000 }, // net 7000
          ],
          billDiscount: { type: "FLAT", amount: 500 },
          roundOffMode: "NONE",
        },
        expected: {
          subtotal: 11000,
          lineDiscountTotal: 1000,
          billDiscount: 500,
          roundOff: 0,
          payable: 9500,
          mrpSavings: 1500,
          lineBillDiscounts: [0, 150, 350],
          lineNets: [0, 2850, 6650],
        },
      },
      {
        name: "21. Loose 0.250 kg × ₹199/kg + 0.100 kg × ₹333/kg with ₹5 flat bill discount",
        input: {
          lines: [
            // 19900 * 250 / 1000 = 4975
            { mrp: 22000, unitPrice: 19900, qtyMilli: 250 },
            // 33300 * 100 / 1000 = 3330
            { mrp: 35000, unitPrice: 33300, qtyMilli: 100 },
          ],
          // subtotal = 8305, billDisc = 500 -> netTotal = 7805
          // NEAREST_RUPEE: .05 -> -5 -> payable 7800
          // totalMrp = 5500 + 3500 = 9000 -> mrpSavings = 1200
          billDiscount: { type: "FLAT", amount: 500 },
          roundOffMode: "NEAREST_RUPEE",
        },
        expected: {
          subtotal: 8305,
          lineDiscountTotal: 0,
          billDiscount: 500,
          roundOff: -5,
          payable: 7800,
          mrpSavings: 1200,
        },
      },
      {
        name: "22. Large wholesale order (500 units × ₹5,000, 3.75% bill discount)",
        input: {
          lines: [
            { mrp: 550000, unitPrice: 500000, qtyMilli: 500000 }, // 250,000,000 paise
          ],
          billDiscount: { type: "PCT", bps: 375 }, // 9,375,000 paise
          roundOffMode: "NONE",
        },
        expected: {
          subtotal: 250000000,
          lineDiscountTotal: 0,
          billDiscount: 9375000,
          roundOff: 0,
          payable: 240625000,
          mrpSavings: 34375000, // 275,000,000 - 240,625,000
        },
      },
    ];

    for (const tc of goldenBills) {
      it(tc.name, () => {
        const res = computeBill(tc.input);
        expect(res.subtotal).toBe(tc.expected.subtotal);
        expect(res.lineDiscountTotal).toBe(tc.expected.lineDiscountTotal);
        expect(res.billDiscount).toBe(tc.expected.billDiscount);
        expect(res.roundOff).toBe(tc.expected.roundOff);
        expect(res.payable).toBe(tc.expected.payable);
        expect(res.mrpSavings).toBe(tc.expected.mrpSavings);

        // Invariant: apportioned bill discounts always sum exactly to res.billDiscount
        const apportionedSum = res.lines.reduce((s, l) => s + l.billDiscount, 0);
        expect(apportionedSum).toBe(res.billDiscount);

        if (tc.expected.lineBillDiscounts) {
          expect(res.lines.map((l) => l.billDiscount)).toEqual(
            tc.expected.lineBillDiscounts,
          );
        }
        if (tc.expected.lineNets) {
          expect(res.lines.map((l) => l.net)).toEqual(tc.expected.lineNets);
        }
      });
    }
  });

  describe("refundForReturnedQty", () => {
    it("refunds exact apportioned net amount on a discounted line", () => {
      const bill = computeBill({
        lines: [
          { mrp: 10000, unitPrice: 10000, qtyMilli: 2000 }, // 2 pcs, net before bill disc = 20000
          { mrp: 10000, unitPrice: 10000, qtyMilli: 1000 }, // 1 pc, net before bill disc = 10000
        ],
        billDiscount: { type: "FLAT", amount: 1000 }, // apportioned: 667 on line 0, 333 on line 1
        roundOffMode: "NONE",
      });

      const line0 = bill.lines[0];
      expect(line0.net).toBe(19333);

      // Return 1 pc (1000 milli) of line 0: 19333 * 1000 / 2000 = 9666.5 -> 9667
      const firstReturn = refundForReturnedQty(line0, 1000, 0);
      expect(firstReturn).toBe(9667);

      // Return the remaining 1 pc: must refund 9666 so total = 19333 (never > line0.net)
      const secondReturn = refundForReturnedQty(line0, 1000, 1000);
      expect(secondReturn).toBe(9666);
      expect(firstReturn + secondReturn).toBe(line0.net);
    });

    it("never over-refunds across 3 sequential partial returns", () => {
      const line = { qtyMilli: 3000, net: 200 }; // ₹2.00 for 3 pcs
      const r1 = refundForReturnedQty(line, 1000, 0); // 67
      const r2 = refundForReturnedQty(line, 1000, 1000); // 66
      const r3 = refundForReturnedQty(line, 1000, 2000); // 67

      expect([r1, r2, r3]).toEqual([67, 66, 67]);
      expect(r1 + r2 + r3).toBe(line.net);
    });

    it("supports line.returnedQtyMilli when 3rd arg is omitted", () => {
      const refund = refundForReturnedQty(
        { qtyMilli: 3000, net: 200, returnedQtyMilli: 1000 },
        1000,
      );
      expect(refund).toBe(66);
    });

    it("rejects returns exceeding billed quantity", () => {
      const line = { qtyMilli: 1000, net: 5000 };
      expect(() => refundForReturnedQty(line, 1001)).toThrowError(BillingError);
      try {
        refundForReturnedQty(line, 500, 600);
      } catch (err) {
        expect(err).toBeInstanceOf(BillingError);
        expect((err as BillingError).code).toBe("INVALID_RETURN_QTY");
      }
    });
  });

  describe("Input validation & BillingError codes", () => {
    it("rejects non-integer values", () => {
      expect(() =>
        computeLine({ unitPrice: 100.5, qtyMilli: 1000 }),
      ).toThrowError(BillingError);

      try {
        computeLine({ unitPrice: 100, qtyMilli: 0.5 });
      } catch (err) {
        expect((err as BillingError).code).toBe("INVALID_INTEGER");
      }
    });

    it("rejects qtyMilli <= 0", () => {
      try {
        computeLine({ unitPrice: 1000, qtyMilli: 0 });
        expect.fail("should have thrown");
      } catch (err) {
        expect(err).toBeInstanceOf(BillingError);
        expect((err as BillingError).code).toBe("INVALID_QTY");
      }

      try {
        computeLine({ unitPrice: 1000, qtyMilli: -250 });
        expect.fail("should have thrown");
      } catch (err) {
        expect(err).toBeInstanceOf(BillingError);
        expect((err as BillingError).code).toBe("INVALID_QTY");
      }
    });

    it("rejects negative unitPrice or mrp", () => {
      try {
        computeLine({ unitPrice: -100, qtyMilli: 1000 });
        expect.fail("should have thrown");
      } catch (err) {
        expect((err as BillingError).code).toBe("NEGATIVE_AMOUNT");
      }

      try {
        computeBill({
          lines: [{ mrp: -1, unitPrice: 100, qtyMilli: 1000 }],
          roundOffMode: "NONE",
        });
        expect.fail("should have thrown");
      } catch (err) {
        expect((err as BillingError).code).toBe("NEGATIVE_AMOUNT");
      }
    });

    it("rejects discounts exceeding amount or > 100%", () => {
      try {
        computeLine({
          unitPrice: 1000,
          qtyMilli: 1000,
          lineDiscount: { type: "FLAT", amount: 1001 },
        });
        expect.fail("should have thrown");
      } catch (err) {
        expect((err as BillingError).code).toBe("DISCOUNT_EXCEEDS_AMOUNT");
      }

      try {
        computeLine({
          unitPrice: 1000,
          qtyMilli: 1000,
          lineDiscount: { type: "PCT", bps: 10001 },
        });
        expect.fail("should have thrown");
      } catch (err) {
        expect((err as BillingError).code).toBe("DISCOUNT_EXCEEDS_AMOUNT");
      }

      try {
        computeBill({
          lines: [{ mrp: 1000, unitPrice: 1000, qtyMilli: 1000 }],
          billDiscount: { type: "FLAT", amount: 1500 },
          roundOffMode: "NONE",
        });
        expect.fail("should have thrown");
      } catch (err) {
        expect((err as BillingError).code).toBe("DISCOUNT_EXCEEDS_AMOUNT");
      }
    });

    it("rejects negative bps", () => {
      try {
        computeLine({
          unitPrice: 1000,
          qtyMilli: 1000,
          lineDiscount: { type: "PCT", bps: -50 },
        });
        expect.fail("should have thrown");
      } catch (err) {
        expect((err as BillingError).code).toBe("INVALID_DISCOUNT");
      }
    });
  });
});
