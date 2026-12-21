import { describe, expect, it } from "vitest";
import { parseScaleBarcode } from "@/lib/pos/scaleBarcode";

function code(base: string) {
  const sum = [...base].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return base + (10 - sum % 10) % 10;
}

describe("weighing scale labels", () => {
  it("parses grams and price in paise from default prefixes", () => {
    expect(parseScaleBarcode(code("210042000375"))).toEqual({ kind: "weight", plu: "00420", qtyMilli: 375 });
    expect(parseScaleBarcode(code("220042003750"))).toEqual({ kind: "price", plu: "00420", amount: 3750 });
  });

  it("supports store-specific prefixes and rejects bad checksums, length and zero quantity", () => {
    expect(parseScaleBarcode(code("270042000375"), { "27": "weight" })).toEqual({ kind: "weight", plu: "00420", qtyMilli: 375 });
    const valid = code("210042000375");
    expect(parseScaleBarcode(valid.slice(0, 12) + (Number(valid[12]) + 1) % 10)).toBeNull();
    expect(parseScaleBarcode("21004")).toBeNull();
    expect(parseScaleBarcode(code("210042000000"))).toBeNull();
    expect(parseScaleBarcode(code("270042000375"))).toBeNull();
  });
});
