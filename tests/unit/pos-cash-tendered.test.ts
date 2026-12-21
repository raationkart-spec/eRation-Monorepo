import { describe, expect, it } from "vitest";
import { parseCashTendered } from "@/lib/pos/payload";
import { posOrderSchema } from "@/lib/schemas/pos";

const items = [{ productId: "item-1", quantity: 1 }];

describe("POS cash tender", () => {
  it("keeps empty and invalid inputs missing, while converting entered rupees to paise", () => {
    expect(parseCashTendered("")).toBeUndefined();
    expect(parseCashTendered(" ")).toBeUndefined();
    expect(parseCashTendered("12.345")).toBeUndefined();
    expect(parseCashTendered("12.34")).toBe(1234);
    expect(parseCashTendered("0")).toBe(0);
  });

  it.each([undefined, null, "", " ", "100", -1, 0.5])(
    "rejects invalid cash tendered value %s",
    (tendered) => {
      expect(posOrderSchema.safeParse({ items, payment: { method: "CASH", tendered } }).success)
        .toBe(false);
    }
  );

  it("accepts explicit cash tender and allows UPI without a tendered amount", () => {
    expect(posOrderSchema.safeParse({ items, payment: { method: "CASH", tendered: 1234 } }).success)
      .toBe(true);
    expect(posOrderSchema.safeParse({ items, payment: { method: "UPI" } }).success).toBe(true);
  });
});
