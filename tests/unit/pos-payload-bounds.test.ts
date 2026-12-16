import { describe, it, expect } from "vitest";
import {
  validateIdempotencyKey,
  sanitizeCustomerName,
  sanitizeCustomerPhone,
  sanitizeReference,
  sanitizeNotes,
  POS_LIMITS,
} from "@/lib/pos/payload";
import { aggregateItemRequests } from "@/lib/inventory/concurrency";
import { computePosRequestHash } from "@/lib/pos/idempotency";

describe("POS Payload Bounds & Validation", () => {
  describe("Idempotency Key Validation", () => {
    it("accepts valid keys between 8 and 128 safe characters", () => {
      expect(validateIdempotencyKey("pos_1727763600000_abc1234").valid).toBe(true);
      expect(validateIdempotencyKey("c1234567-89ab-cdef-0123-456789abcdef").valid).toBe(true);
      expect(validateIdempotencyKey("key-12345678").valid).toBe(true);
      expect(validateIdempotencyKey("valid.key_with:safe+chars=123~@#/").valid).toBe(true);
    });

    it("rejects missing, empty, or non-string keys", () => {
      expect(validateIdempotencyKey(null).valid).toBe(false);
      expect(validateIdempotencyKey(undefined).valid).toBe(false);
      expect(validateIdempotencyKey("").valid).toBe(false);
      expect(validateIdempotencyKey("   ").valid).toBe(false);
      expect(validateIdempotencyKey(12345678).valid).toBe(false);
    });

    it("rejects keys shorter than 8 characters", () => {
      const res = validateIdempotencyKey("short");
      expect(res.valid).toBe(false);
      expect(res.error).toContain("must be between 8 and 128 characters");
    });

    it("rejects keys longer than 128 characters", () => {
      const tooLong = "a".repeat(129);
      const res = validateIdempotencyKey(tooLong);
      expect(res.valid).toBe(false);
      expect(res.error).toContain("must be between 8 and 128 characters");
    });

    it("rejects keys containing invalid/unsafe characters (spaces, control chars, script tags)", () => {
      expect(validateIdempotencyKey("key with spaces 123").valid).toBe(false);
      expect(validateIdempotencyKey("key<script>alert(1)</script>").valid).toBe(false);
      expect(validateIdempotencyKey("key';DROP TABLE orders;--").valid).toBe(false);
      expect(validateIdempotencyKey("key\nnewline\tchar").valid).toBe(false);
    });
  });

  describe("Cart Lines & Aggregated Quantity Limits", () => {
    it("rejects carts with more than 100 cart lines", () => {
      const lines = Array.from({ length: 101 }, (_, i) => ({
        productId: `prod_${i}`,
        quantity: 1,
      }));
      expect(() => aggregateItemRequests(lines)).toThrow("Order cannot exceed 100 cart lines");
    });

    it("accepts carts with up to 100 lines", () => {
      const lines = Array.from({ length: 100 }, (_, i) => ({
        productId: `prod_${i}`,
        quantity: 1,
      }));
      const res = aggregateItemRequests(lines);
      expect(res).toHaveLength(100);
    });

    it("rejects individual item quantity exceeding 10,000", () => {
      expect(() =>
        aggregateItemRequests([{ productId: "prod_1", quantity: 10001 }])
      ).toThrow("exceeds maximum allowed limit (10000)");
    });

    it("rejects duplicate lines aggregating to more than 10,000 for a single product", () => {
      expect(() =>
        aggregateItemRequests([
          { productId: "prod_1", quantity: 6000 },
          { productId: "prod_1", quantity: 5000 },
        ])
      ).toThrow("Aggregated quantity for product prod_1 exceeds maximum allowed limit (10000)");
    });

    it("rejects total order quantity exceeding 50,000", () => {
      const items = [
        { productId: "prod_1", quantity: 10000 },
        { productId: "prod_2", quantity: 10000 },
        { productId: "prod_3", quantity: 10000 },
        { productId: "prod_4", quantity: 10000 },
        { productId: "prod_5", quantity: 10000 },
        { productId: "prod_6", quantity: 1 },
      ];
      expect(() => aggregateItemRequests(items)).toThrow(
        "Total order quantity exceeds maximum allowed limit (50000)"
      );
    });
  });

  describe("Customer, Reference, and Notes Bounds", () => {
    it("bounds customer name to 100 characters and defaults safely", () => {
      expect(sanitizeCustomerName(null)).toBe("Walk-in Customer");
      expect(sanitizeCustomerName("")).toBe("Walk-in Customer");
      expect(sanitizeCustomerName("   ")).toBe("Walk-in Customer");
      const longName = "A".repeat(150);
      const sanitized = sanitizeCustomerName(longName);
      expect(sanitized).toHaveLength(POS_LIMITS.MAX_CUSTOMER_NAME_LENGTH);
      expect(sanitized).toBe("A".repeat(100));
    });

    it("bounds customer phone to 20 characters", () => {
      expect(sanitizeCustomerPhone(null)).toBe("");
      const longPhone = "+91-9876543210-extra-digits-overflow";
      const sanitized = sanitizeCustomerPhone(longPhone);
      expect(sanitized.length).toBeLessThanOrEqual(POS_LIMITS.MAX_CUSTOMER_PHONE_LENGTH);
      expect(sanitized).toBe(longPhone.slice(0, 20));
    });

    it("bounds payment reference to 80 characters", () => {
      expect(sanitizeReference(null)).toBeNull();
      expect(sanitizeReference("   ")).toBeNull();
      const longRef = "UPI/REF/" + "X".repeat(100);
      const sanitized = sanitizeReference(longRef);
      expect(sanitized?.length).toBe(POS_LIMITS.MAX_REFERENCE_LENGTH);
    });

    it("bounds notes to 200 characters", () => {
      expect(sanitizeNotes(null)).toBeNull();
      expect(sanitizeNotes("")).toBeNull();
      const longNotes = "N".repeat(300);
      const sanitized = sanitizeNotes(longNotes);
      expect(sanitized?.length).toBe(POS_LIMITS.MAX_NOTES_LENGTH);
      expect(sanitized).toBe("N".repeat(200));
    });

    it("ensures computePosRequestHash uses bounded values identically", () => {
      const items = [{ productId: "p1", quantity: 1 }];
      const payment = { method: "CASH", tendered: 5000, reference: "R".repeat(120) };
      const customer = { name: "C".repeat(120), phone: "1".repeat(50) };
      const notes = "N".repeat(250);

      const hash1 = computePosRequestHash(items, payment, customer, notes);

      // Passing already bounded values produces the exact same hash
      const hash2 = computePosRequestHash(
        items,
        { method: "CASH", tendered: 5000, reference: "R".repeat(80) },
        { name: "C".repeat(100), phone: "1".repeat(20) },
        "N".repeat(200)
      );

      expect(hash1).toBe(hash2);
    });
  });
});
