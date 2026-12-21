import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";

const testId = vi.hoisted(() => `integ-${crypto.randomUUID().slice(0, 8)}`);
const mockSendEmail = vi.hoisted(() => vi.fn(async () => true));

vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return { db: new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL }) };
});

vi.mock("@/lib/mailer", () => ({
  sendOwnerDigestEmail: mockSendEmail,
}));

import { GET as getIntegrity } from "@/app/api/cron/integrity/route";

const testUrl = process.env.TEST_DATABASE_URL;
const safeTestDb =
  !!testUrl &&
  !/prod/i.test(testUrl) &&
  /localhost|127\.0\.0\.1|test/i.test(testUrl);

describe.skipIf(!safeTestDb)("GET /api/cron/integrity", () => {
  const prodId = `${testId}-prod`;

  beforeAll(async () => {
    process.env.CRON_SECRET = "test-cron-secret-123";
    process.env.OWNER_EMAIL = "owner@example.com";
    await db.category.create({
      data: { slug: testId, name: "Integrity Test", emoji: "🧪" },
    });
    await db.product.create({
      data: {
        id: prodId,
        name: "Integrity Test Item",
        slug: prodId,
        categorySlug: testId,
        unit: "1 pc",
        mrp: 1000,
        price: 900,
        stockMilli: 5000,
        openingStockMilli: 5000,
        emoji: "🧪",
        tags: [],
      },
    });
  });

  beforeEach(() => {
    mockSendEmail.mockClear();
  });

  afterAll(async () => {
    await db.product.deleteMany({ where: { categorySlug: testId } });
    await db.category.deleteMany({ where: { slug: testId } });
    await db.$disconnect();
  });

  it("returns 401 without valid CRON_SECRET", async () => {
    const res1 = await getIntegrity(
      new NextRequest("http://localhost/api/cron/integrity")
    );
    expect(res1.status).toBe(401);

    const res2 = await getIntegrity(
      new NextRequest("http://localhost/api/cron/integrity", {
        headers: { authorization: "Bearer wrong-secret" },
      })
    );
    expect(res2.status).toBe(401);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("detects seeded stock drift and alerts owner only when drift is found", async () => {
    // First, verify clean state sends no email
    const cleanRes = await getIntegrity(
      new NextRequest("http://localhost/api/cron/integrity", {
        headers: { authorization: "Bearer test-cron-secret-123" },
      })
    );
    expect(cleanRes.status).toBe(200);
    const cleanBody = await cleanRes.json();
    // The DB is shared with other integration files running in parallel, so only
    // assert on this test's own product rather than global drift.
    const ownDrift = (body: any) => (body.drifts ?? []).filter((d: any) => d.id === prodId);
    expect(ownDrift(cleanBody)).toHaveLength(0);
    if (cleanBody.driftCount === 0) {
      expect(cleanBody.ok).toBe(true);
      expect(mockSendEmail).not.toHaveBeenCalled();
    }
    mockSendEmail.mockClear();

    // Seed drift: change stockMilli without a StockMovement row
    await db.product.update({
      where: { id: prodId },
      data: { stockMilli: 9000 },
    });

    const driftRes = await getIntegrity(
      new NextRequest("http://localhost/api/cron/integrity", {
        headers: { authorization: "Bearer test-cron-secret-123" },
      })
    );
    expect(driftRes.status).toBe(200);
    const driftBody = await driftRes.json();
    expect(driftBody.ok).toBe(false);
    expect(driftBody.driftCount).toBeGreaterThanOrEqual(1);
    expect(
      driftBody.drifts.some(
        (d: any) => d.ledger === "stock" && d.id === prodId && d.recorded === "9000" && d.expected === "5000"
      )
    ).toBe(true);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);

    // Restore clean state
    await db.product.update({
      where: { id: prodId },
      data: { stockMilli: 5000 },
    });
  });
});
