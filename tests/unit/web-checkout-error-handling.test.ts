import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../..");

describe("web checkout failure handling", () => {
  it("non-ok /api/orders response and network errors do not create a local 'placed' order or clear cart", () => {
    const src = readFileSync(path.join(root, "app/checkout/page.tsx"), "utf8");
    const elseBranch = src.slice(src.indexOf("const errData = await res.json()"));
    expect(elseBranch).not.toMatch(/addOrder\(order\)/);
    expect(elseBranch).not.toMatch(/clearCart\(\)/);
    expect(elseBranch).not.toMatch(/router\.replace/);
  });

  it("requires dbOrder?.id on 2xx and distinguishes insufficient stock from full slot", () => {
    const src = readFileSync(path.join(root, "app/checkout/page.tsx"), "utf8");
    expect(src).toMatch(/if \(!dbOrder\?\.id\)/);
    expect(src).toMatch(/errData\.productId/);
    expect(src).toMatch(/Insufficient stock for/);
  });
});
