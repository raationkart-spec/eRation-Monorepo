import { describe, it, expect, vi, beforeEach } from "vitest";

const postCash = vi.fn(async (..._a: any[]) => ({ id: "cb1" }));
vi.mock("@/lib/accounts/cashbook", () => ({ postCash: (...a: any[]) => postCash(...a) }));

let actorRole = "CASHIER";
let shiftFindFirstResult: any = null;
const shiftFindFirst = vi.fn(async (..._a: any[]) => shiftFindFirstResult);
const deliveryAssignmentFindMany = vi.fn(async (..._a: any[]) => [
  { id: "da1", codCollected: 500, depositedAt: null },
]);
const deliveryAssignmentUpdateMany = vi.fn(async (..._a: any[]) => ({ count: 1 }));

vi.mock("@/lib/db", () => ({
  db: {
    $transaction: async (fn: any) =>
      fn({
        user: {
          findUnique: vi.fn(async ({ where }: any) => {
            if (where.id === "rider1") return { role: "RIDER", name: "Rider 1" };
            return { role: actorRole };
          }),
        },
        $executeRaw: vi.fn(async () => 0),
        deliveryAssignment: {
          aggregate: vi.fn(async () => ({ _sum: { codCollected: 500 } })),
          findMany: (...a: any[]) => deliveryAssignmentFindMany(...a),
          updateMany: (...a: any[]) => deliveryAssignmentUpdateMany(...a),
        },
        cashbookEntry: {
          aggregate: vi.fn(async () => ({ _sum: { amount: 0 } })),
        },
        shift: {
          findFirst: (...a: any[]) => shiftFindFirst(...a),
        },
      }),
  },
}));

import { recordRiderDeposit } from "@/lib/fulfilment/rider";

describe("recordRiderDeposit shift ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actorRole = "CASHIER";
    shiftFindFirstResult = null;
  });

  it("rejects depositing into another cashier's open shift when actor is CASHIER", async () => {
    shiftFindFirstResult = { id: "s_other", cashierId: "other_cashier" };
    await expect(recordRiderDeposit("rider1", 500, "cash1", "s_other")).rejects.toMatchObject({
      status: 403,
    });
  });

  it("allows depositing into another cashier's open shift when actor is MANAGER or ADMIN", async () => {
    actorRole = "MANAGER";
    shiftFindFirstResult = { id: "s_other", cashierId: "other_cashier" };
    const res = await recordRiderDeposit("rider1", 500, "mgr1", "s_other");
    expect(res.shiftId).toBe("s_other");
  });

  it("does not fall back to any open shift when actor has no open shift and no shiftId is given", async () => {
    shiftFindFirstResult = null;
    const res = await recordRiderDeposit("rider1", 500, "cash1");
    expect(shiftFindFirst).toHaveBeenCalledTimes(1);
    expect(res.shiftId).toBeNull();
  });
});
