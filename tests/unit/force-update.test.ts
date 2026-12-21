import { afterEach, describe, expect, it, vi } from "vitest";
import { compareVersions, isBelowMinimum } from "../../Mobile-app/lib/semver";

vi.mock("@/lib/db", () => ({
  db: {
    storeConfig: { findUnique: vi.fn().mockResolvedValue({ id: "default", deliveryFee: 3900 }), create: vi.fn(), findUniqueOrThrow: vi.fn() },
    serviceablePincode: { findMany: vi.fn().mockResolvedValue([{ pincode: "734001" }]) },
  },
}));

describe("force-update gate (P5-6)", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("compares dotted versions numerically", () => {
    expect(compareVersions("1.2.10", "1.2.9")).toBe(1);
    expect(compareVersions("1.0", "1.0.0")).toBe(0);
    expect(compareVersions("0.9.9", "1.0.0")).toBe(-1);
    expect(isBelowMinimum("1.0.0", "1.1.0")).toBe(true);
    expect(isBelowMinimum("1.1.0", "1.1.0")).toBe(false);
    expect(isBelowMinimum("1.0.0", undefined)).toBe(false);
    expect(isBelowMinimum("1.0.0", "0.0.0")).toBe(false);
  });

  it("/api/config exposes minAppVersion and latestAppVersion from env", async () => {
    vi.stubEnv("MIN_APP_VERSION", "1.2.0");
    vi.stubEnv("LATEST_APP_VERSION", "1.3.1");
    const { GET } = await import("@/app/api/config/route");
    const body = await (await GET()).json();
    expect(body).toMatchObject({ minAppVersion: "1.2.0", latestAppVersion: "1.3.1", pincodes: ["734001"] });
  });

  it("selects only public store fields (no POS/cash settings)", async () => {
    const { db } = await import("@/lib/db");
    const { GET } = await import("@/app/api/config/route");
    await GET();
    const select = (db.storeConfig.findUnique as any).mock.calls.at(-1)[0].select;
    expect(select).toMatchObject({ deliveryFee: true, isStoreOpen: true });
    for (const secret of ["printerSettings", "pettyPayoutMaxWithoutApproval", "posMaxDiscountPercent", "cashDenominations", "allowNegativeStock"]) {
      expect(select[secret]).toBeUndefined();
    }
  });

  it("defaults to no gate when env is unset", async () => {
    vi.stubEnv("MIN_APP_VERSION", "");
    vi.stubEnv("LATEST_APP_VERSION", "");
    const { GET } = await import("@/app/api/config/route");
    const body = await (await GET()).json();
    expect(body.minAppVersion).toBe("0.0.0");
  });
});
