"use client";
import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Info, ShieldCheck, ChevronDown, RefreshCw } from "lucide-react";
import { useCart, useCatalog } from "@/lib/store";
import { ProductImage } from "@/components/ProductImage";
import { AddToCartButton } from "@/components/AddToCartButton";
import { ProductCard } from "@/components/ProductCard";
import { EmptyState } from "@/components/misc";
import { ProductDetailSkeleton } from "@/components/skeletons";
import {
  discountPercent,
  formatMoney,
  formatProductUnit,
  getLooseWeightChips,
} from "@/lib/format";
import { availableStockMilli, MILLI_PER_UNIT } from "@/lib/inventory/quantity";
import { useHydrated } from "@/lib/useHydrated";
import { useToast } from "@/components/toast";
import type { Product } from "@/lib/types";

export default function ProductPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const hydrated = useHydrated();
  const cachedProducts = useCatalog((s) => s.products);
  const categories = useCatalog((s) => s.categories);
  const mergeProducts = useCatalog((s) => s.mergeProducts);
  const cartItems = useCart((s) => s.items);
  const setQty = useCart((s) => s.setQty);
  const add = useCart((s) => s.add);
  const show = useToast((s) => s.show);

  const cachedProduct = cachedProducts.find((p) => p.slug === slug && p.isActive) ?? null;
  const [product, setProduct] = useState<Product | null>(cachedProduct);
  const [related, setRelated] = useState<Product[]>([]);
  const [loading, setLoading] = useState(!cachedProduct);
  const [error, setError] = useState<string | null>(null);

  const [nutritionalOpen, setNutritionalOpen] = useState(false);
  const [benefitsOpen, setBenefitsOpen] = useState(false);
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [selectedChipMilli, setSelectedChipMilli] = useState<number>(250);

  const fetchProduct = useCallback(async () => {
    setError(null);
    if (!cachedProduct) setLoading(true);
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(slug)}`);
      if (res.status === 404) {
        setProduct(null);
        setRelated([]);
        return;
      }
      if (!res.ok) throw new Error("Failed to load product");
      const data = await res.json();
      if (data.product) {
        setProduct(data.product);
        const rel: Product[] = Array.isArray(data.related) ? data.related : [];
        setRelated(rel);
        mergeProducts([data.product, ...rel]);
      }
    } catch {
      if (!cachedProduct) {
        setError("Could not load product details.");
      }
    } finally {
      setLoading(false);
    }
  }, [slug, cachedProduct, mergeProducts]);

  useEffect(() => {
    fetchProduct();
  }, [fetchProduct]);

  useEffect(() => {
    if (product?.isLoose) {
      setSelectedChipMilli(product.qtyStepMilli || 250);
    }
  }, [product?.id, product?.isLoose, product?.qtyStepMilli]);

  if (!hydrated || loading) return <ProductDetailSkeleton />;

  if (error) {
    return (
      <div className="mx-auto max-w-2xl p-6 text-center space-y-3">
        <p className="text-sm font-bold text-red-700">{error}</p>
        <button
          type="button"
          onClick={fetchProduct}
          className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-red-700 active:scale-95 transition"
        >
          <RefreshCw size={14} /> Retry
        </button>
      </div>
    );
  }

  if (!product) {
    return (
      <EmptyState
        emoji="🔍"
        title="Product not found"
        ctaLabel="Back to home"
        ctaHref="/"
      />
    );
  }

  const galleryImages =
    Array.isArray(product.imageUrls) && product.imageUrls.length > 0
      ? product.imageUrls
      : product.imageUrl
        ? [product.imageUrl]
        : [];

  const category = categories.find((c) => c.slug === product.categorySlug);
  const discount = discountPercent(product.mrp, product.price);
  const activeImageUrl = galleryImages[selectedImageIndex] || product.imageUrl;
  const weightChips = product.isLoose ? getLooseWeightChips(product) : [];
  const stockMilli = availableStockMilli(product);
  const cartItem = cartItems.find((i) => i.productId === product.id);
  const activeChipMilli = cartItem?.qtyMilli ?? selectedChipMilli;

  return (
    <div className="content-in pb-24 max-w-2xl mx-auto">
      <Link
        href={category ? `/category/${category.slug}` : "/"}
        className="mb-3 inline-flex items-center gap-1.5 text-sm font-bold text-slate-600 hover:text-slate-900 transition-colors"
      >
        <ChevronLeft size={20} /> Back
      </Link>

      <div className="relative overflow-hidden rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm">
        {discount > 0 && (
          <span className="absolute left-4 top-4 z-10 rounded-full bg-emerald-600 px-3 py-1 text-2xs font-extrabold text-white shadow-sm tabular-nums">
            {discount}% OFF
          </span>
        )}
        {galleryImages.length > 1 && (
          <span className="absolute right-4 top-4 z-10 rounded-full bg-slate-900/60 px-2.5 py-0.5 text-3xs font-extrabold text-white backdrop-blur-2xs tabular-nums">
            {selectedImageIndex + 1} / {galleryImages.length}
          </span>
        )}
        <div className="relative">
          <ProductImage
            imageUrl={activeImageUrl}
            emoji={product.emoji}
            alt={product.name}
            className="aspect-square w-full rounded-xl"
            size="text-[120px]"
          />

          {galleryImages.length > 1 && (
            <>
              <button
                type="button"
                onClick={() =>
                  setSelectedImageIndex((prev) =>
                    prev > 0 ? prev - 1 : galleryImages.length - 1
                  )
                }
                className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/80 p-1.5 text-slate-700 shadow-md hover:bg-white transition"
                aria-label="Previous image"
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                onClick={() =>
                  setSelectedImageIndex((prev) =>
                    prev < galleryImages.length - 1 ? prev + 1 : 0
                  )
                }
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/80 p-1.5 text-slate-700 shadow-md hover:bg-white transition"
                aria-label="Next image"
              >
                <ChevronRight size={18} />
              </button>
            </>
          )}
        </div>

        {galleryImages.length > 1 && (
          <div className="mt-3 flex items-center gap-2 overflow-x-auto pb-1 pt-1 scrollbar-none">
            {galleryImages.map((imgUrl, idx) => (
              <button
                key={`${imgUrl}-${idx}`}
                type="button"
                onClick={() => setSelectedImageIndex(idx)}
                className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border bg-slate-50 transition ${
                  selectedImageIndex === idx
                    ? "border-orange-500 ring-2 ring-orange-500/30 scale-105"
                    : "border-slate-200 hover:border-slate-300 opacity-70 hover:opacity-100"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={imgUrl}
                  alt={`Thumbnail ${idx + 1}`}
                  className="h-full w-full object-contain p-0.5"
                />
              </button>
            ))}
          </div>
        )}
      </div>

      <section className="relative z-10 -mt-6 rounded-t-3xl border-t border-slate-200/80 bg-white p-6 shadow-[0_-4px_16px_rgba(0,0,0,0.06)]">
        <div className="mb-4">
          <p className="text-2xs font-extrabold uppercase tracking-widest text-orange-600">
            {product.brand || "Fresh Quality"}
          </p>
          <h1 className="mt-1 text-2xl font-extrabold text-slate-900 tracking-tight">
            {product.name}
          </h1>
          <p className="mt-0.5 text-sm font-medium text-slate-500 tabular-nums">
            {formatProductUnit(product)}
          </p>
        </div>

        {weightChips.length > 0 && (
          <div className="mb-4">
            <p className="mb-1.5 text-2xs font-extrabold uppercase tracking-wider text-slate-400">
              Select Weight
            </p>
            <div className="flex flex-wrap gap-2">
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
                        setQty(product.id, chip.qtyMilli / MILLI_PER_UNIT, undefined, chip.qtyMilli);
                      } else {
                        add(product.id, undefined, undefined, undefined, product, chip.qtyMilli);
                        show(`${product.name} (${chip.label}) added to cart`);
                      }
                    }}
                    className={`rounded-xl border px-3 py-1.5 text-xs font-extrabold tabular-nums transition active:scale-95 ${
                      disabled
                        ? "border-slate-100 bg-slate-50 text-slate-300 cursor-not-allowed"
                        : isSelected
                        ? "border-orange-500 bg-orange-50 text-orange-700"
                        : "border-slate-200 bg-white text-slate-700 hover:border-orange-300"
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between border-b border-slate-100 pb-5 mb-5">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-2xl font-black text-slate-900 tabular-nums">
                {formatMoney(product.price)}
              </span>
              {discount > 0 && (
                <span className="text-sm font-medium text-slate-400 line-through tabular-nums">
                  {formatMoney(product.mrp)}
                </span>
              )}
              {discount > 0 && (
                <span className="rounded bg-emerald-100 px-2 py-0.5 text-2xs font-extrabold text-emerald-700 tabular-nums">
                  {discount}% OFF
                </span>
              )}
            </div>
            <p className="mt-1 text-2xs font-semibold text-slate-400">
              (Inclusive of all taxes)
            </p>
          </div>

          <div className="w-36">
            <AddToCartButton product={product} selectedQtyMilli={product.isLoose ? selectedChipMilli : undefined} />
          </div>
        </div>

        {product.description && (
          <div className="mb-6">
            <h3 className="mb-2 text-base font-bold text-slate-900">Product Description</h3>
            <p className="text-sm leading-relaxed font-medium text-slate-600">
              {product.description}
            </p>
          </div>
        )}

        <div className="space-y-3 mb-8">
          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-slate-50/50">
            <button
              type="button"
              onClick={() => setNutritionalOpen(!nutritionalOpen)}
              className="flex w-full items-center justify-between p-4 text-left text-sm font-bold text-slate-800 hover:bg-slate-100/50 transition-colors"
            >
              <span className="flex items-center gap-2">
                <Info size={18} className="text-orange-600" /> Nutritional Information
              </span>
              <ChevronDown
                size={18}
                className={`text-slate-400 transition-transform ${
                  nutritionalOpen ? "rotate-180" : ""
                }`}
              />
            </button>
            {nutritionalOpen && (
              <div className="border-t border-slate-200/60 p-4 pt-3 text-xs font-semibold text-slate-600">
                <ul className="space-y-2 tabular-nums">
                  <li className="flex justify-between border-b border-slate-200/40 pb-1">
                    <span>Energy</span> <span>87 kcal</span>
                  </li>
                  <li className="flex justify-between border-b border-slate-200/40 pb-1">
                    <span>Total Fat</span> <span>6.0 g</span>
                  </li>
                  <li className="flex justify-between border-b border-slate-200/40 pb-1">
                    <span>Protein</span> <span>3.3 g</span>
                  </li>
                  <li className="flex justify-between border-b border-slate-200/40 pb-1">
                    <span>Calcium</span> <span>150 mg</span>
                  </li>
                </ul>
                <p className="mt-2.5 text-2xs text-slate-400">*Per 100g approximate values</p>
              </div>
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-slate-50/50">
            <button
              type="button"
              onClick={() => setBenefitsOpen(!benefitsOpen)}
              className="flex w-full items-center justify-between p-4 text-left text-sm font-bold text-slate-800 hover:bg-slate-100/50 transition-colors"
            >
              <span className="flex items-center gap-2">
                <ShieldCheck size={18} className="text-emerald-600" /> Product Quality & Benefits
              </span>
              <ChevronDown
                size={18}
                className={`text-slate-400 transition-transform ${
                  benefitsOpen ? "rotate-180" : ""
                }`}
              />
            </button>
            {benefitsOpen && (
              <div className="border-t border-slate-200/60 p-4 pt-3 text-xs font-semibold text-slate-600">
                <ul className="list-disc list-inside space-y-2">
                  <li>Handpicked fresh daily for maximum nutrition</li>
                  <li>Strict quality standards with zero synthetic preservatives</li>
                  <li>Hygienically packed and stored at optimum temperatures</li>
                  <li>100% Satisfaction or instant return policy</li>
                </ul>
              </div>
            )}
          </div>
        </div>

        {related.length > 0 && (
          <section className="mt-8">
            <h3 className="mb-4 text-lg font-bold text-slate-900">Similar Products</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {related.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
          </section>
        )}
      </section>

      <div className="fixed inset-x-0 bottom-0 z-40 mx-auto max-w-2xl border-t border-slate-200/90 bg-white/95 p-3.5 shadow-[0_-4px_20px_rgba(0,0,0,0.08)] backdrop-blur-md">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-black text-slate-900 tabular-nums">{formatMoney(product.price)}</span>
              {discount > 0 && (
                <span className="text-xs font-semibold text-slate-400 line-through tabular-nums">
                  {formatMoney(product.mrp)}
                </span>
              )}
            </div>
            <p className="text-[10px] font-bold text-slate-400 tabular-nums">
              Unit: {formatProductUnit(product)}
            </p>
          </div>
          <div className="w-36">
            <AddToCartButton product={product} selectedQtyMilli={product.isLoose ? selectedChipMilli : undefined} />
          </div>
        </div>
      </div>
    </div>
  );
}
