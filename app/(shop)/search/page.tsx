"use client";
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { useCatalog } from "@/lib/store";
import { ProductCard } from "@/components/ProductCard";
import { EmptyState } from "@/components/misc";
import { ProductGridSkeleton, Skel } from "@/components/skeletons";
import { SearchBar } from "@/components/SearchBar";
import type { Product } from "@/lib/types";

function SearchResults() {
  const params = useSearchParams();
  const q = (params.get("q") ?? "").trim();
  const mergeProducts = useCatalog((s) => s.mergeProducts);

  const [results, setResults] = useState<Product[]>([]);
  const [trending, setTrending] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runSearch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (q) {
        const res = await fetch(
          `/api/products?q=${encodeURIComponent(q)}&limit=40`
        );
        if (!res.ok) throw new Error("Search failed");
        const data = await res.json();
        const list: Product[] = Array.isArray(data.products) ? data.products : [];
        setResults(list);
        mergeProducts(list);
      } else {
        const res = await fetch("/api/products/trending");
        if (res.ok) {
          const data = await res.json();
          const list: Product[] = Array.isArray(data.products) ? data.products : [];
          if (list.length > 0) {
            setTrending(list);
            mergeProducts(list);
            return;
          }
        }
        const fallback = await fetch("/api/products?featured=true&limit=6");
        if (fallback.ok) {
          const data = await fallback.json();
          const list: Product[] = Array.isArray(data.products) ? data.products : [];
          setTrending(list);
          mergeProducts(list);
        }
      }
    } catch {
      setError("Could not search products right now. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [q, mergeProducts]);

  useEffect(() => {
    runSearch();
  }, [runSearch]);

  const popularTags = ["Atta", "Doodh", "Chini", "Bread", "Paneer", "Organic", "Snacks"];

  return (
    <div className="content-in pb-24 space-y-4">
      <SearchBar />

      {loading ? (
        <div>
          <Skel className="h-6 w-40" />
          <Skel className="mb-3 mt-2 h-4 w-24" />
          <ProductGridSkeleton count={6} />
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50/70 p-6 text-center space-y-3">
          <p className="text-sm font-bold text-red-700">{error}</p>
          <button
            type="button"
            onClick={runSearch}
            className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-red-700 active:scale-95 transition"
          >
            <RefreshCw size={14} /> Retry
          </button>
        </div>
      ) : q ? (
        <>
          <h1 className="mb-1 text-xl font-black text-slate-900">
            Results for &quot;{q}&quot;
          </h1>
          <p className="mb-4 text-2xs font-semibold text-slate-400 tabular-nums">
            {results.length} {results.length === 1 ? "product" : "products"} found
          </p>
          {results.length === 0 ? (
            <EmptyState
              emoji="🔎"
              title={`No results for "${q}"`}
              subtitle="Try searching for atta, doodh, bread, or chini"
            />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {results.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="space-y-6">
          <div>
            <h2 className="mb-2.5 text-sm font-extrabold uppercase tracking-wider text-slate-400">
              Popular Searches
            </h2>
            <div className="flex flex-wrap gap-2">
              {popularTags.map((tag) => (
                <Link
                  key={tag}
                  href={`/search?q=${encodeURIComponent(tag)}`}
                  className="rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-orange-50 hover:border-orange-200 hover:text-orange-600 transition"
                >
                  🔍 {tag}
                </Link>
              ))}
            </div>
          </div>

          {trending.length > 0 && (
            <div>
              <h2 className="mb-3 text-base font-black text-slate-900">Trending Right Now</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {trending.map((p) => (
                  <ProductCard key={p.id} product={p} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<ProductGridSkeleton count={6} />}>
      <SearchResults />
    </Suspense>
  );
}
