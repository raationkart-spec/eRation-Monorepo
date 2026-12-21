"use client";
import { useState } from "react";
import Link from "next/link";
import type { Product } from "@/lib/types";
import {
  discountPercent,
  formatMoney,
  formatProductUnit,
  getLooseWeightChips,
} from "@/lib/format";
import { availableStockMilli, MILLI_PER_UNIT } from "@/lib/inventory/quantity";
import { useCart } from "@/lib/store";
import { ProductImage } from "./ProductImage";
import { AddToCartButton } from "./AddToCartButton";
import { useToast } from "./toast";

export function ProductCard({ product }: { product: Product }) {
  const discount = discountPercent(product.mrp, product.price);
  const stockMilli = availableStockMilli(product);
  const stepMilli = product.isLoose ? product.qtyStepMilli || 250 : MILLI_PER_UNIT;
  const outOfStock = stockMilli < stepMilli;
  const lowMilli = product.lowStockMilli ?? (product.lowStockThreshold ?? 5) * MILLI_PER_UNIT;
  const low = !outOfStock && stockMilli <= lowMilli;

  const weightChips = product.isLoose ? getLooseWeightChips(product) : [];
  const [selectedChipMilli, setSelectedChipMilli] = useState<number>(
    weightChips[0]?.qtyMilli ?? stepMilli
  );

  const items = useCart((s) => s.items);
  const setQty = useCart((s) => s.setQty);
  const add = useCart((s) => s.add);
  const show = useToast((s) => s.show);
  const cartItem = items.find((i) => i.productId === product.id);
  const activeChipMilli = cartItem?.qtyMilli ?? selectedChipMilli;

  return (
    <article
      className={`group relative flex flex-col rounded-2xl border border-slate-200/90 bg-white p-2.5 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-slate-300 ${
        outOfStock ? "opacity-75" : ""
      }`}
    >
      <Link
        href={`/product/${product.slug}`}
        className="relative block overflow-hidden rounded-xl bg-slate-50"
      >
        {discount > 0 && (
          <span className="absolute left-1.5 top-1.5 z-10 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-extrabold tracking-tight text-white shadow-xs tabular-nums">
            {discount}% OFF
          </span>
        )}
        <ProductImage
          imageUrl={product.imageUrl}
          emoji={product.emoji}
          alt={product.name}
          className={`aspect-square rounded-xl transition-transform duration-300 group-hover:scale-105 ${
            outOfStock ? "grayscale-[40%]" : ""
          }`}
          size="text-6xl"
        />
        {outOfStock && (
          <span className="absolute inset-x-2 bottom-2 rounded-lg bg-slate-900/75 py-1 text-center text-[10px] font-bold text-white backdrop-blur-xs">
            Out of stock
          </span>
        )}
      </Link>

      <div className="mt-2.5 flex flex-1 flex-col">
        <Link href={`/product/${product.slug}`}>
          <h3 className="line-clamp-2 min-h-[36px] text-sm font-semibold leading-snug text-slate-800 group-hover:text-orange-600 transition-colors">
            {product.name}
          </h3>
        </Link>

        <p className="mt-0.5 text-xs font-medium text-slate-500 tabular-nums">
          {formatProductUnit(product)}
        </p>

        {weightChips.length > 0 && !outOfStock && (
          <div
            className="mt-1.5 flex flex-wrap gap-1"
            role="group"
            aria-label={`Select weight for ${product.name}`}
          >
            {weightChips.map((chip) => {
              const disabled = chip.qtyMilli > stockMilli;
              const isSelected = activeChipMilli === chip.qtyMilli;
              return (
                <button
                  key={chip.qtyMilli}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setSelectedChipMilli(chip.qtyMilli);
                    if (cartItem) {
                      setQty(
                        product.id,
                        chip.qtyMilli / MILLI_PER_UNIT,
                        undefined,
                        chip.qtyMilli
                      );
                    } else {
                      add(
                        product.id,
                        undefined,
                        undefined,
                        undefined,
                        product,
                        chip.qtyMilli
                      );
                      show(`${product.name} (${chip.label}) added to cart`);
                    }
                  }}
                  className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold tabular-nums transition active:scale-95 ${
                    disabled
                      ? "border-slate-100 bg-slate-50 text-slate-300 cursor-not-allowed"
                      : isSelected
                      ? "border-orange-500 bg-orange-50 text-orange-700"
                      : "border-slate-200 bg-white text-slate-600 hover:border-orange-300 hover:text-orange-600"
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        )}

        {low && (
          <p className="mt-1 text-[11px] font-bold text-amber-600 tabular-nums">
            Only {product.isLoose ? `${(stockMilli / 1000).toFixed(2).replace(/\.?0+$/, "")} ${product.uom?.toLowerCase() ?? "kg"}` : product.stockQty} left
          </p>
        )}

        <div className="mt-auto flex items-end justify-between gap-1.5 pt-2.5">
          <div className="min-w-0">
            <p className="text-sm sm:text-base font-extrabold leading-tight text-slate-900 tabular-nums">
              {formatMoney(product.price)}
            </p>
            {discount > 0 && (
              <p className="text-[11px] font-medium text-slate-400 line-through tabular-nums">
                {formatMoney(product.mrp)}
              </p>
            )}
          </div>
          <div className="w-[90px] shrink-0">
            <AddToCartButton
              product={product}
              size="sm"
              selectedQtyMilli={product.isLoose ? selectedChipMilli : undefined}
            />
          </div>
        </div>
      </div>
    </article>
  );
}

export function ProductCardSkeleton() {
  return (
    <div className="flex flex-col rounded-2xl border border-slate-200/80 bg-white p-2.5 shadow-sm">
      <div className="aspect-square animate-pulse rounded-xl bg-slate-100" />
      <div className="mt-2.5 h-3.5 w-3/4 animate-pulse rounded-md bg-slate-100" />
      <div className="mt-2 h-3 w-1/3 animate-pulse rounded-md bg-slate-100" />
      <div className="mt-3 h-8 w-full animate-pulse rounded-lg bg-slate-100" />
    </div>
  );
}
