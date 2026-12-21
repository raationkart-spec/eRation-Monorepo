import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { GET as getProducts } from "@/app/api/products/route";

const testId = vi.hoisted(() => `catperf-${crypto.randomUUID().slice(0, 8)}`);

vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return { db: new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL }) };
});

const testUrl = process.env.TEST_DATABASE_URL;
const safeTestDb =
  !!testUrl &&
  !/prod/i.test(testUrl) &&
  /localhost|127\.0\.0\.1|test/i.test(testUrl);

describe.skipIf(!safeTestDb)("Catalog search ranking, pagination, and compatibility", () => {
  const prodIds: string[] = [];

  beforeAll(async () => {
    await db.category.create({
      data: {
        slug: testId,
        name: "Catalog Perf Test",
        emoji: "🌾",
        isActive: true,
      },
    });

    const items = [
      {
        id: `${testId}-atta`,
        name: "Aashirvaad Select Atta",
        slug: `${testId}-atta`,
        unit: "5 kg",
        mrp: 32000,
        price: 29500,
        stockMilli: 10000,
        openingStockMilli: 10000,
        emoji: "🌾",
        tags: ["atta", "flour"],
        sortOrder: 1,
        barcode: "8901111111111",
      },
      {
        id: `${testId}-milk`,
        name: "Amul Taaza Milk",
        slug: `${testId}-milk`,
        unit: "1 L",
        mrp: 7200,
        price: 7000,
        stockMilli: 20000,
        openingStockMilli: 20000,
        emoji: "🥛",
        tags: ["milk", "dairy"],
        sortOrder: 2,
        barcode: "8902222222222",
      },
      {
        id: `${testId}-soap`,
        name: "Dettol Original Soap",
        slug: `${testId}-soap`,
        unit: "125 g",
        mrp: 5000,
        price: 4500,
        stockMilli: 15000,
        openingStockMilli: 15000,
        emoji: "🧼",
        tags: ["soap"],
        sortOrder: 3,
        barcode: "8901234567890",
      },
      {
        id: `${testId}-sugar`,
        name: "Uttam Sulphurless Sugar",
        slug: `${testId}-sugar`,
        unit: "1 kg",
        mrp: 5500,
        price: 4800,
        stockMilli: 15000,
        openingStockMilli: 15000,
        emoji: "🍬",
        tags: ["sugar"],
        sortOrder: 4,
      },
      {
        id: `${testId}-tea`,
        name: "Tata Tea Gold",
        slug: `${testId}-tea`,
        unit: "250 g",
        mrp: 15000,
        price: 13500,
        stockMilli: 12000,
        openingStockMilli: 12000,
        emoji: "🍵",
        tags: ["tea"],
        sortOrder: 5,
      },
    ];

    for (const item of items) {
      await db.product.create({
        data: {
          ...item,
          categorySlug: testId,
          isActive: true,
        },
      });
      prodIds.push(item.id);
    }

    await db.productBarcode.create({
      data: {
        productId: `${testId}-soap`,
        code: "8909998887776",
        unitMultiplierMilli: 1000,
      },
    });
  });

  afterAll(async () => {
    await db.productBarcode.deleteMany({ where: { productId: { in: prodIds } } });
    await db.product.deleteMany({ where: { categorySlug: testId } });
    await db.category.deleteMany({ where: { slug: testId } });
    await db.$disconnect();
  });

  it("finds atta for Hinglish 'aata' and milk for 'doodh'", async () => {
    const resAtta = await getProducts(
      new NextRequest(`http://localhost/api/products?q=aata&category=${testId}`)
    );
    expect(resAtta.status).toBe(200);
    const bodyAtta = await resAtta.json();
    expect(bodyAtta.products.some((p: any) => p.id === `${testId}-atta`)).toBe(true);

    const resMilk = await getProducts(
      new NextRequest(`http://localhost/api/products?q=doodh&category=${testId}`)
    );
    expect(resMilk.status).toBe(200);
    const bodyMilk = await resMilk.json();
    expect(bodyMilk.products.some((p: any) => p.id === `${testId}-milk`)).toBe(true);
  });

  it("ranks exact barcode match first (Product.barcode and ProductBarcode.code)", async () => {
    const res1 = await getProducts(
      new NextRequest(`http://localhost/api/products?q=8901234567890`)
    );
    const body1 = await res1.json();
    expect(body1.products[0]?.id).toBe(`${testId}-soap`);

    const res2 = await getProducts(
      new NextRequest(`http://localhost/api/products?q=8909998887776`)
    );
    const body2 = await res2.json();
    expect(body2.products[0]?.id).toBe(`${testId}-soap`);
  });

  it("paginates deterministically with cursor and no duplicates", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;

    do {
      const url = new URL(`http://localhost/api/products`);
      url.searchParams.set("category", testId);
      url.searchParams.set("limit", "2");
      if (cursor) url.searchParams.set("cursor", cursor);

      const res = await getProducts(new NextRequest(url));
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.products.length).toBeLessThanOrEqual(2);
      for (const p of data.products) {
        seen.push(p.id);
      }
      cursor = data.nextCursor;
      pages++;
    } while (cursor && pages < 10);

    expect(pages).toBe(3);
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
  });

  it("preserves old-client compatibility when limit is omitted and sets Cache-Control", async () => {
    const res = await getProducts(
      new NextRequest(`http://localhost/api/products?category=${testId}`)
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(
      "public, s-maxage=60, stale-while-revalidate=300"
    );
    const data = await res.json();
    expect(Array.isArray(data.products)).toBe(true);
    expect(data.products).toHaveLength(5);
    expect(data.products[0]).toHaveProperty("stockQty");
    expect(data.products[0]).not.toHaveProperty("costPrice");
  });
});
