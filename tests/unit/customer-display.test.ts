import { describe, it, expect } from "vitest";
import {
  buildUpiPayload,
  INITIAL_CUSTOMER_DISPLAY_STATE,
  reduceCustomerDisplayState,
} from "@/lib/pos/customerDisplay";

const {
  getCustomerDisplayUrl,
  isAllowedNavigationUrl,
} = require("../../desktop/src/validation");

describe("Customer-Facing Display Unit Tests", () => {
  describe("buildUpiPayload", () => {
    it("formats amount in rupees with two decimals (am=347.00) and URL-encodes store name", () => {
      const uri = buildUpiPayload({
        vpa: "semart@upi",
        storeName: "Semart & Sons Siliguri",
        amountPaise: 34700,
        billNo: "POS-2026-001",
      });

      expect(uri).toBe(
        "upi://pay?pa=semart%40upi&pn=Semart%20%26%20Sons%20Siliguri&am=347.00&tn=POS-2026-001&cu=INR"
      );
    });

    it("safely formats non-positive or invalid amounts as 0.00", () => {
      const uri = buildUpiPayload({
        vpa: "shop@icici",
        storeName: "Semart",
        amountPaise: -500,
      });
      expect(uri).toContain("am=0.00");
      expect(uri).toContain("tn=POS");
      expect(uri).toContain("cu=INR");
    });
  });

  describe("reduceCustomerDisplayState", () => {
    it("transitions cleanly across idle -> cart -> pay -> done -> idle", () => {
      const s0 = INITIAL_CUSTOMER_DISPLAY_STATE;
      expect(s0.mode).toBe("idle");

      const s1 = reduceCustomerDisplayState(s0, {
        type: "cart",
        lines: [
          {
            key: "prod-1",
            name: "Aashirvaad Atta 5kg",
            qtyLabel: "1 × 5 kg",
            rate: 25000,
            amount: 25000,
          },
        ],
        itemCount: 1,
        savings: 3000,
        total: 25000,
        lastAddedKey: "prod-1",
        storeName: "Semart",
      });
      expect(s1.mode).toBe("cart");
      if (s1.mode === "cart") {
        expect(s1.total).toBe(25000);
        expect(s1.savings).toBe(3000);
        expect(s1.lastAddedKey).toBe("prod-1");
      }

      const s2 = reduceCustomerDisplayState(s1, {
        type: "payment",
        amountDue: 25000,
        upiPayload: "upi://pay?pa=semart%40upi&pn=Semart&am=250.00&tn=POS&cu=INR",
        paid: false,
        changeDue: 0,
      });
      expect(s2.mode).toBe("pay");
      if (s2.mode === "pay") {
        expect(s2.amountDue).toBe(25000);
        expect(s2.upiPayload).toContain("am=250.00");
      }

      const s3 = reduceCustomerDisplayState(s2, {
        type: "payment",
        amountDue: 25000,
        upiPayload: "upi://pay?pa=semart%40upi&pn=Semart&am=250.00&tn=POS-042&cu=INR",
        paid: true,
        changeDue: 15300,
        billNo: "POS-042",
      });
      expect(s3.mode).toBe("done");
      if (s3.mode === "done") {
        expect(s3.changeDue).toBe(15300);
        expect(s3.billNo).toBe("POS-042");
      }

      const s4 = reduceCustomerDisplayState(s3, { type: "idle" });
      expect(s4.mode).toBe("idle");
    });

    it("ignores sync-request messages without altering state", () => {
      const s1 = reduceCustomerDisplayState(INITIAL_CUSTOMER_DISPLAY_STATE, {
        type: "sync-request",
      });
      expect(s1).toEqual(INITIAL_CUSTOMER_DISPLAY_STATE);
    });
  });

  describe("Desktop display route validation", () => {
    const targetUrl = "http://localhost:3000/admin/pos";

    it("derives same-origin /pos/display URL", () => {
      expect(getCustomerDisplayUrl(targetUrl)).toBe("http://localhost:3000/pos/display");
    });

    it("allows /pos/display on same origin and blocks cross-origin navigation", () => {
      expect(
        isAllowedNavigationUrl("http://localhost:3000/pos/display", targetUrl)
      ).toBe(true);
      expect(
        isAllowedNavigationUrl("http://localhost:3000/pos/display", targetUrl, {
          allowDisplayOnly: true,
        })
      ).toBe(true);
      expect(
        isAllowedNavigationUrl("http://localhost:3000/admin/pos", targetUrl, {
          allowDisplayOnly: true,
        })
      ).toBe(false);
      expect(
        isAllowedNavigationUrl("https://evil.example.com/pos/display", targetUrl)
      ).toBe(false);
    });
  });
});
