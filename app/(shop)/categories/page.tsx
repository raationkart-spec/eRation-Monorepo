"use client";
import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useCatalog } from "@/lib/store";
import { useHydrated } from "@/lib/useHydrated";
import { Skel } from "@/components/skeletons";
import { ProductImage } from "@/components/ProductImage";
import { ProductCard, ProductCardSkeleton } from "@/components/ProductCard";
import { EmptyState } from "@/components/misc";
import type { Product } from "@/lib/types";

export default function CategoriesPage() {
  const hydrated = useHydrated();
  const categories = useCatalog((s) => s.categories);
  const mergeProducts = useCatalog((s) => s.mergeProducts);

  const activeCats = categories
    .filter((c) => c.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const [selectedSlug, setSelectedSlug] = useState<string>(
    activeCats[0]?.slug ?? "fruits-vegetables"
  );
  const [catProducts, setCatProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const currentCategory =
    activeCats.find((c) => c.slug === selectedSlug) ?? activeCats[0];
  const activeSlug = currentCategory?.slug ?? selectedSlug;

  const loadCategory = useCallback(async () => {
    if (!activeSlug) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/products?category=${encodeURIComponent(activeSlug)}&limit=40`
      );
      if (!res.ok) throw new Error("Failed to load products");
      const data = await res.json();
      const list: Product[] = Array.isArray(data.products) ? data.products : [];
      setCatProducts(list);
      mergeProducts(list);
    } catch {
      setError("Could not load category items.");
    } finally {
      setLoading(false);
    }
  }, [activeSlug, mergeProducts]);

  useEffect(() => {
    loadCategory();
  }, [loadCategory]);

  if (!hydrated)
    return (
      <div className="space-y-4 p-4">
        <Skel className="h-7 w-48" />
        <div className="flex gap-4">
          <Skel className="h-80 w-24 rounded-2xl" />
          <Skel className="h-80 flex-1 rounded-2xl" />
        </div>
      </div>
    );

  return (
    <div className="fixed inset-x-0 top-16 bottom-16 z-10 flex overflow-hidden bg-slate-50">
      <aside
        aria-label="Categories"
        className="h-full w-24 shrink-0 overflow-y-auto no-scrollbar border-r border-slate-200/80 bg-white p-2 space-y-2 shadow-xs"
      >
        {activeCats.map((c) => {
          const isSel = activeSlug === c.slug;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedSlug(c.slug)}
              className={`flex w-full flex-col items-center gap-1.5 rounded-xl p-2.5 transition-all active:scale-95 ${
                isSel
                  ? "bg-orange-500/10 text-orange-600 font-extrabold shadow-2xs border border-orange-200/60"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <div className="relative flex h-12 w-12 items-center justify-center overflow-hidden rounded-full border border-slate-100 bg-slate-50">
                {c.imageUrl ? (
                  <ProductImage
                    imageUrl={c.imageUrl}
                    emoji={c.emoji}
                    alt={c.name}
                    className="h-full w-full"
                  />
                ) : (
                  <span className="text-2xl select-none">{c.emoji}</span>
                )}
              </div>
              <span className="text-center text-2xs font-bold leading-tight line-clamp-2">
                {c.name}
              </span>
            </button>
          );
        })}
      </aside>

      <main className="h-full flex-1 overflow-y-auto p-4 pb-24">
        <div className="mb-3.5 flex items-center justify-between">
          <div>
            <h1 className="text-lg font-black text-slate-900 leading-tight">
              {currentCategory?.name}
            </h1>
            <p className="text-2xs font-semibold text-slate-400">
              Fresh items delivered in 10 mins
            </p>
          </div>
          {!loading && (
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-2xs font-extrabold text-slate-500 tabular-nums">
              {catProducts.length} items
            </span>
          )}
        </div>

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
              onClick={loadCategory}
              className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-red-700 active:scale-95 transition"
            >
              <RefreshCw size={14} /> Retry
            </button>
          </div>
        ) : catProducts.length === 0 ? (
          <EmptyState emoji="📦" title="No products in this category yet" />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {catProducts.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
