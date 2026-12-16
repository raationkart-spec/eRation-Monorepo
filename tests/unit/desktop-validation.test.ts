import { describe, it, expect } from "vitest";
const {
  ALLOWED_PAPER_WIDTHS,
  DEFAULT_SETTINGS,
  sanitizeSettings,
  safeFormatCurrency,
  safeFormatQuantity,
  sanitizeReceiptData,
} = require("../../desktop/src/validation");

describe("Desktop POS Validation & Sanitization Unit Tests", () => {
  describe("sanitizeSettings", () => {
    it("drops unknown keys and strictly retains whitelisted keys only", () => {
      const untrustedPayload = {
        printerName: "EPSON TM-T88VI",
        paperWidth: "80mm",
        terminalId: "COUNTER_A1",
        __proto__: { injected: true },
        maliciousCommand: "rm -rf /",
        arbitraryField: "drop me",
      };

      const result = sanitizeSettings(untrustedPayload);
      expect(result.valid).toBe(true);
      expect(result.sanitized).toEqual({
        printerName: "EPSON TM-T88VI",
        paperWidth: "80mm",
        terminalId: "COUNTER_A1",
      });
      expect((result.sanitized as any).maliciousCommand).toBeUndefined();
      expect((result.sanitized as any).arbitraryField).toBeUndefined();
    });

    it("accepts valid paperWidth: 58mm and 80mm", () => {
      const res80 = sanitizeSettings({ paperWidth: "80mm" });
      expect(res80.valid).toBe(true);
      expect(res80.sanitized.paperWidth).toBe("80mm");

      const res58 = sanitizeSettings({ paperWidth: "58mm" });
      expect(res58.valid).toBe(true);
      expect(res58.sanitized.paperWidth).toBe("58mm");
    });

    it("rejects invalid or CSS injection paperWidth values", () => {
      const badWidths = [
        "100mm",
        "76mm",
        "80mm; body { display:none }",
        '<script>alert("css")</script>',
        "",
        "auto",
      ];

      for (const bad of badWidths) {
        const res = sanitizeSettings({ paperWidth: bad });
        expect(res.valid).toBe(false);
        expect(res.error).toContain("Invalid paperWidth");
      }
    });

    it("enforces printerName string bounds and rejects control characters", () => {
      // Normal valid name
      const validRes = sanitizeSettings({ printerName: "POS-Printer-01" });
      expect(validRes.valid).toBe(true);
      expect(validRes.sanitized.printerName).toBe("POS-Printer-01");

      // Too long (> 100 chars)
      const longName = "A".repeat(101);
      const longRes = sanitizeSettings({ printerName: longName });
      expect(longRes.valid).toBe(false);
      expect(longRes.error).toContain("exceeds maximum length");

      // Control character / newline injection
      const controlRes = sanitizeSettings({ printerName: "Printer\nExploit" });
      expect(controlRes.valid).toBe(false);
      expect(controlRes.error).toContain("control characters");

      // Non-string
      const nonStringRes = sanitizeSettings({ printerName: 12345 as any });
      expect(nonStringRes.valid).toBe(false);
      expect(nonStringRes.error).toContain("must be a string");
    });

    it("enforces safe alphanumeric terminalId format (1-32 chars)", () => {
      expect(sanitizeSettings({ terminalId: "REG_01" }).valid).toBe(true);
      expect(sanitizeSettings({ terminalId: "terminal-counter-99" }).valid).toBe(true);

      // Invalid characters
      expect(sanitizeSettings({ terminalId: "REG 01" }).valid).toBe(false);
      expect(sanitizeSettings({ terminalId: "REG;DROP" }).valid).toBe(false);
      expect(sanitizeSettings({ terminalId: "REG<script>" }).valid).toBe(false);

      // Exceeds 32 chars
      expect(sanitizeSettings({ terminalId: "A".repeat(33) }).valid).toBe(false);
    });

    it("rejects non-object or null input payloads safely", () => {
      expect(sanitizeSettings(null).valid).toBe(false);
      expect(sanitizeSettings(undefined).valid).toBe(false);
      expect(sanitizeSettings("string" as any).valid).toBe(false);
      expect(sanitizeSettings([1, 2, 3] as any).valid).toBe(false);
    });
  });

  describe("safeFormatCurrency", () => {
    it("formats normal paise to rupees with 2 decimals", () => {
      expect(safeFormatCurrency(12000, 2)).toBe("120.00");
      expect(safeFormatCurrency(99, 2)).toBe("0.99");
      expect(safeFormatCurrency(12000, 0)).toBe("120");
    });

    it("handles undefined, null, NaN, and invalid strings without throwing TypeError", () => {
      expect(safeFormatCurrency(undefined, 2)).toBe("0.00");
      expect(safeFormatCurrency(null, 2)).toBe("0.00");
      expect(safeFormatCurrency(NaN, 2)).toBe("0.00");
      expect(safeFormatCurrency("invalid", 2)).toBe("0.00");
      expect(safeFormatCurrency({} as any, 2)).toBe("0.00");
    });
  });

  describe("safeFormatQuantity", () => {
    it("formats positive quantities safely", () => {
      expect(safeFormatQuantity(5)).toBe("5");
      expect(safeFormatQuantity("3")).toBe("3");
    });

    it("handles non-numeric or negative values safely", () => {
      expect(safeFormatQuantity(undefined)).toBe("0");
      expect(safeFormatQuantity(null)).toBe("0");
      expect(safeFormatQuantity(NaN)).toBe("0");
      expect(safeFormatQuantity(-5)).toBe("0");
      expect(safeFormatQuantity("foo")).toBe("0");
    });
  });

  describe("sanitizeReceiptData", () => {
    it("sanitizes missing or non-numeric receipt fields", () => {
      const rawReceipt = {
        orderNumber: "POS-001",
        items: [
          { name: "Bread", price: undefined, total: "bad", quantity: null },
        ],
        subtotal: undefined,
        discount: null,
        total: NaN,
        changeDue: "invalid",
      };

      const clean = sanitizeReceiptData(rawReceipt);
      expect(clean).not.toBeNull();
      expect(clean.subtotal).toBe(0);
      expect(clean.discount).toBe(0);
      expect(clean.total).toBe(0);
      expect(clean.changeDue).toBe(0);
      expect(clean.items[0].price).toBe(0);
      expect(clean.items[0].total).toBe(0);
      expect(clean.items[0].quantity).toBe(1);
    });

    it("returns null for non-object receipt", () => {
      expect(sanitizeReceiptData(null)).toBeNull();
      expect(sanitizeReceiptData(undefined)).toBeNull();
      expect(sanitizeReceiptData("string")).toBeNull();
    });
  });
});
