"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { History, Plus } from "lucide-react";
import { useCart } from "@/lib/store";
import { formatMoney, formatProductUnit } from "@/lib/format";
import { ProductImage } from "./ProductImage";
import { useToast } from "./toast";
import type { Product } from "@/lib/types";

export function BuyItAgain({ fallbackProducts = [] }: { fallbackProducts?: Product[] }) {
  const { status } = useSession();
  const add = useCart((s) => s.add);
  const show = useToast((s) => s.show);
  const [frequent, setFrequent] = useState<Product[]>([]);

  useEffect(() => {
    if (status !== "authenticated") return;
    let cancelled = false;
    fetch("/api/orders")
      .then((r) => (r.ok ? r.json() : null))
      .then(async (data) => {
        if (cancelled || !Array.isArray(data?.orders)) return;
        const countByProduct = new Map<string, number>();
        for (const order of data.orders) {
          for (const item of order.items ?? []) {
            if (!item.productId) continue;
            countByProduct.set(
              item.productId,
              (countByProduct.get(item.productId) ?? 0) + (item.quantity || 1)
            );
          }
        }
        const topIds = Array.from(countByProduct.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10)
          .map(([id]) => id);
        if (topIds.length === 0) return;

        const res = await fetch(`/api/products?ids=${encodeURIComponent(topIds.join(","))}`);
        if (!res.ok || cancelled) return;
        const prodData = await res.json();
        if (!Array.isArray(prodData.products)) return;
        const byId = new Map<string, Product>(prodData.products.map((p: Product) => [p.id, p]));
        const ordered = topIds
          .map((id) => byId.get(id))
          .filter((p): p is Product => Boolean(p && p.isActive));
        if (!cancelled && ordered.length > 0) {
          setFrequent(ordered);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [status]);

  const displayItems =
    frequent.length > 0 ? frequent : fallbackProducts.slice(0, 8);

  if (displayItems.length === 0) return null;

  return (
    <section className="my-5">
      <div className="flex items-center justify-between mb-3">
        <h3 className="flex items-center gap-2 text-base sm:text-lg font-black text-slate-900">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-orange-100 text-orange-600">
            <History size={17} />
          </span>
          Buy it Again
        </h3>
        <span className="text-2xs font-extrabold uppercase text-slate-400 tracking-wider">
          Frequent Picks
        </span>
      </div>

      <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 pt-1">
        {displayItems.map((p) => (
          <div
            key={p.id}
            className="group relative flex w-32 shrink-0 snap-start flex-col justify-between rounded-2xl border border-orange-200/60 bg-white p-2.5 shadow-xs hover:border-orange-400 hover:shadow-md transition-all"
          >
            <Link
              href={`/product/${p.slug}`}
              className="relative mb-2 block aspect-square w-full overflow-hidden rounded-xl bg-orange-50/50 p-2"
            >
              <ProductImage
                imageUrl={p.imageUrl}
                emoji={p.emoji}
                alt={p.name}
                className="h-full w-full object-contain mix-blend-multiply"
                size="text-3xl"
              />
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  add(p.id, undefined, undefined, undefined, p);
                  show(`${p.name} added to cart 🛒`);
                }}
                aria-label={`Add ${p.name}`}
                className="absolute bottom-1 right-1 flex h-7 w-7 items-center justify-center rounded-full bg-orange-600 text-white shadow-md transition-all hover:bg-orange-700 active:scale-90"
              >
                <Plus size={16} />
              </button>
            </Link>

            <div className="space-y-0.5">
              <h4 className="line-clamp-1 text-xs font-bold text-slate-900 group-hover:text-orange-600 transition-colors">
                {p.name}
              </h4>
              <p className="text-2xs font-medium text-slate-400 truncate tabular-nums">
                {formatProductUnit(p)}
              </p>
              <div className="flex items-baseline justify-between pt-1">
                <span className="text-xs font-black text-orange-600 tabular-nums">
                  {formatMoney(p.price)}
                </span>
                {p.mrp > p.price && (
                  <span className="text-[10px] text-slate-400 line-through tabular-nums">
                    {formatMoney(p.mrp)}
                  </span>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
