"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { legalLinks, storeInfo } from "@/lib/storeInfo";
import { useCatalog } from "@/lib/store";
import { BannerCarousel } from "@/components/BannerCarousel";
import { CategoryChip } from "@/components/CategoryChip";
import { ProductCard, ProductCardSkeleton } from "@/components/ProductCard";
import { SectionHeader } from "@/components/misc";
import { HomeSkeleton } from "@/components/skeletons";
import { useHydrated } from "@/lib/useHydrated";
import { QuickStories } from "@/components/QuickStories";
import { BuyItAgain } from "@/components/BuyItAgain";
import { FlashDeals } from "@/components/FlashDeals";
import { ChefsChoiceBundle } from "@/components/ChefsChoiceBundle";
import type { Product } from "@/lib/types";

export default function HomePage() {
  const hydrated = useHydrated();
  const categories = useCatalog((s) => s.categories);
  const banners = useCatalog((s) => s.banners);
  const mergeProducts = useCatalog((s) => s.mergeProducts);

  const [featuredProducts, setFeaturedProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchHomeProducts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/products?featured=true&limit=60");
      if (!res.ok) throw new Error("Failed to load products");
      const data = await res.json();
      const list: Product[] = Array.isArray(data.products) ? data.products : [];
      setFeaturedProducts(list);
      mergeProducts(list);
    } catch {
      setError("Could not load featured products. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, [mergeProducts]);

  useEffect(() => {
    fetchHomeProducts();
  }, [fetchHomeProducts]);

  const activeCats = useMemo(
    () =>
      categories
        .filter((c) => c.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [categories]
  );

  const sections = useMemo(
    () =>
      activeCats
        .map((cat) => ({
          category: cat,
          products: featuredProducts.filter(
            (p) => p.categorySlug === cat.slug && p.isActive
          ),
        }))
        .filter((s) => s.products.length > 0),
    [activeCats, featuredProducts]
  );

  if (!hydrated) return <HomeSkeleton />;

  return (
    <div className="content-in space-y-6">
      <QuickStories />

      <BannerCarousel banners={banners} />

      {/* Category Grid */}
      {activeCats.length > 0 && (
        <section aria-label="Shop by Category">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-base font-extrabold tracking-tight text-slate-900">
              Shop by Category
            </h2>
            <Link
              href="/categories"
              className="text-xs font-bold text-orange-600 hover:underline"
            >
              View all →
            </Link>
          </div>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 sm:gap-3">
            {activeCats.slice(0, 12).map((c) => (
              <div key={c.id} className="flex justify-center">
                <CategoryChip category={c} />
              </div>
            ))}
          </div>
        </section>
      )}

      <BuyItAgain fallbackProducts={featuredProducts} />

      <FlashDeals />

      <ChefsChoiceBundle />

      {loading && featuredProducts.length === 0 ? (
        <section className="space-y-3" aria-label="Loading products">
          <div className="h-5 w-40 animate-pulse rounded-md bg-slate-200" />
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <ProductCardSkeleton key={i} />
            ))}
          </div>
        </section>
      ) : error && featuredProducts.length === 0 ? (
        <div className="rounded-2xl border border-red-200 bg-red-50/70 p-6 text-center space-y-3">
          <p className="text-sm font-bold text-red-700">{error}</p>
          <button
            type="button"
            onClick={fetchHomeProducts}
            className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-red-700 active:scale-95 transition"
          >
            <RefreshCw size={14} /> Retry
          </button>
        </div>
      ) : (
        sections.map((section) => (
          <section key={section.category.id}>
            <SectionHeader
              title={section.category.name}
              href={`/category/${section.category.slug}`}
            />
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
              {section.products.slice(0, 8).map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
          </section>
        ))
      )}

      {/* Storefront Footer */}
      <footer className="mt-8 border-t border-slate-100 pt-6 pb-4 text-center text-xs text-slate-400">
        <p className="font-bold text-slate-600">Semart • Siliguri</p>
        <p className="mt-1 text-2xs">Daily groceries & essentials delivered fast across Siliguri.</p>
        <div className="mt-3">
          <a
            href={`https://wa.me/${storeInfo.phone.replace(/\D/g, "")}?text=${encodeURIComponent(
              `Hi ${storeInfo.brandName}, I'd like to place a grocery order.`
            )}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-2xs font-extrabold text-emerald-700 hover:bg-emerald-100 transition"
          >
            💬 Order on WhatsApp
          </a>
        </div>
        <nav
          aria-label="Legal"
          className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-2xs font-semibold"
        >
          {legalLinks.map((l) => (
            <Link key={l.href} href={l.href} className="text-slate-500 underline hover:text-orange-500">
              {l.label}
            </Link>
          ))}
        </nav>
        <p className="mt-3 text-[10px] text-slate-300">© 2026 Semart. All rights reserved.</p>
      </footer>
    </div>
  );
}
