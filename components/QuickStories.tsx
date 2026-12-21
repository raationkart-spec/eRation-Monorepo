"use client";
import { useEffect, useState } from "react";
import { Sparkles, Tag, TrendingUp, Leaf, Cookie } from "lucide-react";
import { ProductCard, ProductCardSkeleton } from "./ProductCard";
import type { Product } from "@/lib/types";

type StoryId = "new" | "deals" | "trending" | "organic" | "snacks";

const STORIES: {
  id: StoryId;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  gradient: boolean;
}[] = [
  { id: "new", label: "New Arrivals", icon: Sparkles, gradient: true },
  { id: "deals", label: "Best Deals", icon: Tag, gradient: true },
  { id: "trending", label: "Trending", icon: TrendingUp, gradient: true },
  { id: "organic", label: "Organic", icon: Leaf, gradient: false },
  { id: "snacks", label: "Snacks", icon: Cookie, gradient: false },
];

export function QuickStories() {
  const [active, setActive] = useState<StoryId | null>(null);
  const [cache, setCache] = useState<Partial<Record<StoryId, Product[]>>>({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!active || cache[active]) return;
    let cancelled = false;
    setLoading(true);

    const url =
      active === "trending"
        ? "/api/products/trending"
        : active === "new"
        ? "/api/products?sort=newest&limit=12"
        : active === "deals"
        ? "/api/products?discounted=true&limit=12"
        : active === "organic"
        ? "/api/products?q=organic&limit=12"
        : "/api/products?category=snacks-beverages&limit=12";

    fetch(url)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data.products) ? data.products : [];
        setCache((prev) => ({ ...prev, [active]: list }));
      })
      .catch(() => {
        if (!cancelled) setCache((prev) => ({ ...prev, [active]: [] }));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [active, cache]);

  const results = active ? cache[active] ?? [] : [];

  return (
    <section className="-mt-2">
      <div className="no-scrollbar -mx-4 flex gap-5 overflow-x-auto px-4 pb-1 pt-2">
        {STORIES.map((story) => {
          const Icon = story.icon;
          const isActive = active === story.id;
          return (
            <button
              key={story.id}
              type="button"
              onClick={() => setActive((cur) => (cur === story.id ? null : story.id))}
              className="flex min-w-[72px] flex-col items-center gap-2 group"
            >
              <div
                className={`flex h-16 w-16 items-center justify-center rounded-full p-[3px] shadow-md transition-transform group-active:scale-95 ${
                  isActive
                    ? "bg-gradient-to-tr from-orange-600 to-amber-500 ring-2 ring-orange-300"
                    : story.gradient
                    ? "bg-gradient-to-tr from-orange-500 to-amber-400"
                    : "bg-slate-200"
                }`}
              >
                <div className="flex h-full w-full items-center justify-center rounded-full border-2 border-white bg-white">
                  <Icon size={22} className={isActive ? "text-orange-600" : "text-slate-500"} />
                </div>
              </div>
              <span
                className={`text-2xs font-semibold ${
                  isActive ? "text-orange-600" : "text-slate-700"
                }`}
              >
                {story.label}
              </span>
            </button>
          );
        })}
      </div>

      {active && (
        <div className="mt-3">
          {loading && !cache[active] ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <ProductCardSkeleton key={i} />
              ))}
            </div>
          ) : results.length === 0 ? (
            <p className="py-6 text-center text-xs font-semibold text-slate-400">
              Nothing here yet — check back soon.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
              {results.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
