import { limitPublicCatalog } from "@/lib/publicRateLimit";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import {
  MILLI_PER_UNIT,
  publicProductOmit,
  withLegacyStockThreshold,
} from "@/lib/inventory/quantity";
import { expandQuery } from "@/lib/search/synonyms";
import { CATALOG_CACHE_HEADERS, cachedCatalogQuery } from "@/lib/catalogCache";

const DEFAULT_LIMIT = 40;
const MAX_LIMIT = 100;
/**
 * Legacy compatibility cap for older installed mobile builds that call
 * GET /api/products without `limit` or `cursor` params and expect the full
 * array in `{ products }`.
 */
const LEGACY_UNPAGINATED_CAP = 500;

function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, "\\$&");
}

function parseLimit(raw: string | null): number {
  if (!raw) return DEFAULT_LIMIT;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_LIMIT;
  return Math.min(parsed, MAX_LIMIT);
}

export async function GET(request: NextRequest) {
  const limited = await limitPublicCatalog();
  if (limited) return limited;
  try {
    const { searchParams } = new URL(request.url);
    const idsParam = searchParams.get("ids")?.trim() || "";
    const category = searchParams.get("category")?.trim() || "";
    const rawQuery = (searchParams.get("q") ?? searchParams.get("search") ?? "").trim();
    const sort = searchParams.get("sort")?.trim() || "";
    const featured = searchParams.get("featured") === "true";
    const inStock = searchParams.get("inStock") === "true";
    const under99 = searchParams.get("under99") === "true";
    const discounted = searchParams.get("discounted") === "true";
    const limitParam = searchParams.get("limit");
    const cursorParam = searchParams.get("cursor")?.trim() || "";

    if (idsParam) {
      const ids = Array.from(
        new Set(
          idsParam
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        )
      ).slice(0, MAX_LIMIT);
      if (ids.length === 0) {
        return NextResponse.json(
          { products: [], nextCursor: null, hasMore: false },
          { headers: CATALOG_CACHE_HEADERS }
        );
      }
      const rows = await db.product.findMany({
        where: { id: { in: ids }, isActive: true },
        omit: publicProductOmit,
      });
      return NextResponse.json(
        { products: rows.map(withLegacyStockThreshold), nextCursor: null, hasMore: false },
        { headers: CATALOG_CACHE_HEADERS }
      );
    }

    const isPaginated = limitParam !== null || cursorParam !== "";
    const limit = isPaginated ? parseLimit(limitParam) : LEGACY_UNPAGINATED_CAP;

    const cacheKey = [
      "api-products",
      category,
      rawQuery,
      sort,
      String(featured),
      String(inStock),
      String(under99),
      String(discounted),
      String(limit),
      cursorParam,
    ];

    const payload = await cachedCatalogQuery(cacheKey, async () => {
      if (rawQuery) {
        const expanded = expandQuery(rawQuery).slice(0, 16);
        const terms = expanded.length > 0 ? expanded : [rawQuery.toLowerCase()];

        const offset = cursorParam.startsWith("s:")
          ? Math.max(0, Number.parseInt(cursorParam.slice(2), 10) || 0)
          : 0;

        const conditions: Prisma.Sql[] = [Prisma.sql`p."isActive" = true`];
        if (category) {
          conditions.push(Prisma.sql`p."categorySlug" = ${category}`);
        }
        if (featured) {
          conditions.push(Prisma.sql`p."isFeatured" = true`);
        }
        if (inStock) {
          conditions.push(
            Prisma.sql`((p."isLoose" = false AND p."stockMilli" >= ${MILLI_PER_UNIT}) OR (p."isLoose" = true AND p."stockMilli" >= p."qtyStepMilli"))`
          );
        }
        if (under99) {
          conditions.push(Prisma.sql`p."price" < 9900`);
        }
        if (discounted) {
          conditions.push(Prisma.sql`p."mrp" > p."price"`);
        }

        const barcodeExactSql = Prisma.sql`(
          LOWER(COALESCE(p."barcode", '')) = LOWER(${rawQuery})
          OR LOWER(COALESCE(p."itemCode", '')) = LOWER(${rawQuery})
          OR EXISTS (
            SELECT 1 FROM "ProductBarcode" pb
            WHERE pb."productId" = p."id" AND LOWER(pb."code") = LOWER(${rawQuery})
          )
        )`;

        const termMatchClauses = terms.map((t) => {
          const likePattern = `%${escapeLike(t)}%`;
          return Prisma.sql`(
            LOWER(p."name") LIKE LOWER(${likePattern}) ESCAPE '\\'
            OR LOWER(COALESCE(p."brand", '')) LIKE LOWER(${likePattern}) ESCAPE '\\'
            OR LOWER(array_to_string(p."tags", ' ')) LIKE LOWER(${likePattern}) ESCAPE '\\'
            OR similarity(LOWER(p."name"), LOWER(${t})) > 0.25
          )`;
        });

        conditions.push(
          Prisma.sql`(${barcodeExactSql} OR ${Prisma.join(termMatchClauses, " OR ")})`
        );

        const termScoreClauses = terms.map((t) => {
          const prefixPattern = `${escapeLike(t)}%`;
          const containsPattern = `%${escapeLike(t)}%`;
          return Prisma.sql`CASE
            WHEN LOWER(p."name") LIKE LOWER(${prefixPattern}) ESCAPE '\\' THEN 100.0
            WHEN LOWER(p."name") LIKE LOWER(${containsPattern}) ESCAPE '\\' THEN 60.0
            WHEN LOWER(COALESCE(p."brand", '')) LIKE LOWER(${containsPattern}) ESCAPE '\\' THEN 40.0
            WHEN LOWER(array_to_string(p."tags", ' ')) LIKE LOWER(${containsPattern}) ESCAPE '\\' THEN 35.0
            ELSE similarity(LOWER(p."name"), LOWER(${t})) * 50.0
          END`;
        });

        const rawPrefix = `${escapeLike(rawQuery)}%`;
        const scoreExpr = Prisma.sql`(
          CASE WHEN ${barcodeExactSql} THEN 10000.0 ELSE 0.0 END
          + CASE
              WHEN LOWER(p."name") = LOWER(${rawQuery}) THEN 500.0
              WHEN LOWER(p."name") LIKE LOWER(${rawPrefix}) ESCAPE '\\' THEN 250.0
              ELSE 0.0
            END
          + GREATEST(${Prisma.join(termScoreClauses, ", ")})
        )`;

        let orderSql = Prisma.sql`score DESC, p."sortOrder" ASC, p."id" ASC`;
        if (sort === "price_asc") {
          orderSql = Prisma.sql`p."price" ASC, score DESC, p."id" ASC`;
        } else if (sort === "price_desc") {
          orderSql = Prisma.sql`p."price" DESC, score DESC, p."id" ASC`;
        } else if (sort === "newest") {
          orderSql = Prisma.sql`p."createdAt" DESC, score DESC, p."id" ASC`;
        }

        const ranked = await db.$queryRaw<{ id: string; score: number }[]>`
          SELECT p."id", ${scoreExpr} AS score
          FROM "Product" p
          WHERE ${Prisma.join(conditions, " AND ")}
          ORDER BY ${orderSql}
          LIMIT ${limit + 1}
          OFFSET ${offset}
        `;

        const hasMore = ranked.length > limit;
        const pageIds = ranked.slice(0, limit).map((r) => r.id);

        if (pageIds.length === 0) {
          return { products: [], nextCursor: null, hasMore: false };
        }

        const rows = await db.product.findMany({
          where: { id: { in: pageIds } },
          omit: publicProductOmit,
        });

        const rowById = new Map(rows.map((r) => [r.id, r]));
        const ordered = pageIds
          .map((id) => rowById.get(id))
          .filter((p): p is NonNullable<typeof p> => Boolean(p))
          .map(withLegacyStockThreshold);

        return {
          products: ordered,
          nextCursor: hasMore ? `s:${offset + limit}` : null,
          hasMore,
        };
      }

      // Non-search path: cursor pagination on Prisma
      const where: Prisma.ProductWhereInput = { isActive: true };
      const andClauses: Prisma.ProductWhereInput[] = [];

      if (category) where.categorySlug = category;
      if (featured) where.isFeatured = true;
      if (under99) where.price = { lt: 9900 };
      if (discounted) {
        andClauses.push({ mrp: { gt: db.product.fields.price } });
      }
      if (inStock) {
        andClauses.push({
          OR: [
            { isLoose: false, stockMilli: { gte: MILLI_PER_UNIT } },
            { isLoose: true, stockMilli: { gte: db.product.fields.qtyStepMilli } },
          ],
        });
      }
      if (andClauses.length > 0) {
        where.AND = andClauses;
      }

      let orderBy: Prisma.ProductOrderByWithRelationInput[] = [
        { sortOrder: "asc" },
        { id: "asc" },
      ];
      if (sort === "price_asc") orderBy = [{ price: "asc" }, { id: "asc" }];
      else if (sort === "price_desc") orderBy = [{ price: "desc" }, { id: "asc" }];
      else if (sort === "newest") orderBy = [{ createdAt: "desc" }, { id: "asc" }];

      const rows = await db.product.findMany({
        where,
        orderBy,
        take: limit + 1,
        ...(cursorParam ? { cursor: { id: cursorParam }, skip: 1 } : {}),
        omit: publicProductOmit,
      });

      const hasMore = rows.length > limit;
      const items = rows.slice(0, limit);
      const nextCursor = hasMore && items.length > 0 ? items[items.length - 1].id : null;

      return {
        products: items.map(withLegacyStockThreshold),
        nextCursor,
        hasMore,
      };
    });

    return NextResponse.json(payload, { headers: CATALOG_CACHE_HEADERS });
  } catch (error) {
    console.error("GET /api/products error:", error);
    return NextResponse.json(
      { error: "Failed to fetch products" },
      { status: 500 }
    );
  }
}
