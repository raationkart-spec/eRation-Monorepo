"use client";
import { use, useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw, Loader2 } from "lucide-react";
import { useCatalog } from "@/lib/store";
import { ProductCard, ProductCardSkeleton } from "@/components/ProductCard";
import { EmptyState } from "@/components/misc";
import { CategorySkeleton } from "@/components/skeletons";
import { useHydrated } from "@/lib/useHydrated";
import { FilterBar, type SortOption } from "@/components/FilterBar";
import type { Product } from "@/lib/types";

const PAGE_SIZE = 24;

export default function CategoryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const hydrated = useHydrated();
  const categories = useCatalog((s) => s.categories);
  const mergeProducts = useCatalog((s) => s.mergeProducts);

  const [sort, setSort] = useState<SortOption>("popular");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [under99, setUnder99] = useState(false);
  const [discountedOnly, setDiscountedOnly] = useState(false);

  const [items, setItems] = useState<Product[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const buildUrl = useCallback(
    (cursor?: string | null) => {
      const q = new URLSearchParams();
      q.set("category", slug);
      q.set("limit", String(PAGE_SIZE));
      if (sort !== "popular" && sort !== "discount_desc") q.set("sort", sort);
      if (inStockOnly) q.set("inStock", "true");
      if (under99) q.set("under99", "true");
      if (discountedOnly) q.set("discounted", "true");
      if (cursor) q.set("cursor", cursor);
      return `/api/products?${q.toString()}`;
    },
    [slug, sort, inStockOnly, under99, discountedOnly]
  );

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(buildUrl(null));
      if (!res.ok) throw new Error("Failed to load category");
      const data = await res.json();
      const fetched: Product[] = Array.isArray(data.products) ? data.products : [];
      setItems(fetched);
      mergeProducts(fetched);
      setNextCursor(data.nextCursor ?? null);
      setHasMore(Boolean(data.hasMore));
    } catch {
      setError("Could not load products for this category.");
    } finally {
      setLoading(false);
    }
  }, [buildUrl, mergeProducts]);

  const loadMore = useCallback(async () => {
    if (!hasMore || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(buildUrl(nextCursor));
      if (!res.ok) throw new Error("Failed to load more");
      const data = await res.json();
      const fetched: Product[] = Array.isArray(data.products) ? data.products : [];
      setItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const merged = [...prev];
        for (const p of fetched) {
          if (!seen.has(p.id)) merged.push(p);
        }
        return merged;
      });
      mergeProducts(fetched);
      setNextCursor(data.nextCursor ?? null);
      setHasMore(Boolean(data.hasMore));
    } catch {
      // Keep existing items; user can retry via button
    } finally {
      setLoadingMore(false);
    }
  }, [hasMore, nextCursor, loadingMore, buildUrl, mergeProducts]);

  useEffect(() => {
    loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          loadMore();
        }
      },
      { rootMargin: "240px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loadMore]);

  if (!hydrated) return <CategorySkeleton />;

  const category = categories.find((c) => c.slug === slug);
  if (!category && !loading) {
    return (
      <EmptyState
        emoji="🔍"
        title="Category not found"
        ctaLabel="Back to home"
        ctaHref="/"
      />
    );
  }

  const displayed =
    sort === "discount_desc"
      ? [...items].sort((a, b) => {
          const da = a.mrp > 0 ? (a.mrp - a.price) / a.mrp : 0;
          const db = b.mrp > 0 ? (b.mrp - b.price) / b.mrp : 0;
          return db - da;
        })
      : items;

  return (
    <div className="content-in max-w-3xl mx-auto pb-28">
      <div className="mb-3 pt-2">
        <h1 className="flex items-center gap-2 text-2xl font-black text-slate-900 tracking-tight">
          <span className="select-none">{category?.emoji ?? "🛒"}</span>
          {category?.name ?? slug}
        </h1>
        <p className="text-2xs font-semibold text-slate-400">
          Fresh items delivered all across Siliguri
        </p>
      </div>

      <FilterBar
        sort={sort}
        onSortChange={setSort}
        inStockOnly={inStockOnly}
        onToggleInStock={() => setInStockOnly((v) => !v)}
        under99={under99}
        onToggleUnder99={() => setUnder99((v) => !v)}
        discountedOnly={discountedOnly}
        onToggleDiscounted={() => setDiscountedOnly((v) => !v)}
      />

      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <ProductCardSkeleton key={i} />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50/70 p-6 text-center space-y-3">
          <p className="text-sm font-bold text-red-700">{error}</p>
          <button
            type="button"
            onClick={loadInitial}
            className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-red-700 active:scale-95 transition"
          >
            <RefreshCw size={14} /> Retry
          </button>
        </div>
      ) : displayed.length === 0 ? (
        <EmptyState
          emoji="📦"
          title="No products match these filters"
          subtitle="Try clearing filters or check back soon"
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {displayed.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>

          <div ref={sentinelRef} className="mt-6 flex justify-center py-2">
            {loadingMore ? (
              <span className="inline-flex items-center gap-2 text-xs font-bold text-slate-400">
                <Loader2 size={16} className="animate-spin" /> Loading more...
              </span>
            ) : hasMore ? (
              <button
                type="button"
                onClick={loadMore}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 shadow-2xs hover:bg-slate-50 active:scale-95 transition"
              >
                Load more products
              </button>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
