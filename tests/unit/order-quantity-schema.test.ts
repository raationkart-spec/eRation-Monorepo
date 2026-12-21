import { describe, expect, it } from "vitest";
import { orderItemSchema } from "@/lib/schemas/order";

describe("order item quantity schema", () => {
  it("accepts whole-unit quantity", () => {
    expect(orderItemSchema.safeParse({ productId: "p1", quantity: 2 }).success).toBe(true);
  });
  it("rejects fractional quantity without qtyMilli", () => {
    expect(orderItemSchema.safeParse({ productId: "p1", quantity: 0.25 }).success).toBe(false);
  });
  it("accepts mobile loose payload (fractional quantity + qtyMilli)", () => {
    const r = orderItemSchema.safeParse({ productId: "p1", quantity: 0.25, qtyMilli: 250 });
    expect(r.success).toBe(true);
  });
  it("rejects non-integer qtyMilli", () => {
    expect(orderItemSchema.safeParse({ productId: "p1", qtyMilli: 250.5 }).success).toBe(false);
  });
});
