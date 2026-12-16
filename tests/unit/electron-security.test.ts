import { describe, it, expect } from "vitest";
import { escapeHtml, generateThermalReceiptHtml } from "@/lib/pos/receiptFormatter";
import type { ReceiptData } from "@/lib/types";

describe("Electron Security & Thermal Print Formatting Unit Tests", () => {
  describe("escapeHtml", () => {
    it("escapes dangerous HTML characters to prevent XSS / markup injection", () => {
      const malicious = '<script>alert("pwned")</script>&<img src="x" onerror="steal()"/>';
      const clean = escapeHtml(malicious);

      expect(clean).not.toContain("<script>");
      expect(clean).not.toContain("</script>");
      expect(clean).not.toContain("<img");
      expect(clean).toContain("&lt;script&gt;");
      expect(clean).toContain("&amp;");
      expect(clean).toContain("&quot;");
    });

    it("handles null, undefined, and non-string inputs safely", () => {
      expect(escapeHtml(null)).toBe("");
      expect(escapeHtml(undefined)).toBe("");
      expect(escapeHtml(123 as any)).toBe("123");
    });
  });

  describe("generateThermalReceiptHtml", () => {
    it("escapes all receipt fields before interpolation into HTML string", () => {
      const receipt: ReceiptData = {
        orderId: "ord_1",
        orderNumber: 'POS-001<script>alert("xss")</script>',
        channel: "POS",
        storeName: '<b>QuickCart Supermarket</b> & Co"',
        storeAddress: "Station Feeder Road <img onerror=1 />",
        cashierName: 'Cashier <iframe src="evil.com">',
        customerName: 'Hacker <script>evil()</script>',
        createdAt: new Date().toISOString(),
        items: [
          {
            name: 'Apples <script>alert("item")</script>',
            unit: "1 kg",
            quantity: 2,
            price: 12000,
            total: 24000,
          },
        ],
        subtotal: 24000,
        discount: 0,
        total: 24000,
        paymentMethod: "CASH",
        amountPaid: 24000,
        tendered: 25000,
        changeDue: 1000,
        reference: 'REF<script>alert("ref")</script>',
      };

      const html = generateThermalReceiptHtml(receipt, "80mm");

      // Verify no unescaped script, iframe, or image tags exist in the output HTML
      expect(html).not.toContain("<script>");
      expect(html).not.toContain("<iframe");
      expect(html).not.toContain("<img onerror");
      expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
      expect(html).toContain("&lt;b&gt;QuickCart Supermarket&lt;/b&gt; &amp; Co&quot;");
      expect(html).toContain("&lt;script&gt;alert(&quot;item&quot;)&lt;/script&gt;");
      expect(html).toContain("&lt;script&gt;alert(&quot;ref&quot;)&lt;/script&gt;");

      // Verify page size CSS
      expect(html).toContain("size: 80mm auto");
    });

    it("supports 58mm paper width layout", () => {
      const receipt: ReceiptData = {
        orderId: "ord_2",
        orderNumber: "POS-002",
        channel: "POS",
        storeName: "QuickCart",
        storeAddress: "Siliguri",
        createdAt: new Date().toISOString(),
        items: [],
        subtotal: 1000,
        discount: 0,
        total: 1000,
        paymentMethod: "CASH",
        amountPaid: 1000,
      };

      const html = generateThermalReceiptHtml(receipt, "58mm");
      expect(html).toContain("size: 58mm auto");
      expect(html).toContain("width: 54mm");
    });
  });
});
