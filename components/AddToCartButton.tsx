"use client";
import { availableStockMilli, MILLI_PER_UNIT } from "@/lib/inventory/quantity";
import { Minus, Plus } from "lucide-react";
import { useCart } from "@/lib/store";
import { formatLooseQty } from "@/lib/format";
import type { Product } from "@/lib/types";
import { useToast } from "./toast";
import clsx from "clsx";

export function AddToCartButton({
  product,
  size = "md",
  selectedQtyMilli,
}: {
  product: Product;
  size?: "sm" | "md";
  selectedQtyMilli?: number;
}) {
  const items = useCart((s) => s.items);
  const add = useCart((s) => s.add);
  const setQty = useCart((s) => s.setQty);
  const show = useToast((s) => s.show);

  const item = items.find((i) => i.productId === product.id);
  const stepMilli = product.isLoose
    ? product.qtyStepMilli && product.qtyStepMilli > 0
      ? product.qtyStepMilli
      : 250
    : MILLI_PER_UNIT;
  const maxMilli = availableStockMilli(product);
  const outOfStock = maxMilli < stepMilli;
  const currentMilli = item ? item.qtyMilli ?? Math.round(item.quantity * MILLI_PER_UNIT) : 0;

  const dims =
    size === "sm" ? "h-8 text-xs min-w-[76px]" : "h-10 text-sm min-w-[100px]";

  if (outOfStock) {
    return (
      <button
        type="button"
        disabled
        aria-label={`${product.name} out of stock`}
        className={clsx(
          "w-full rounded-xl border border-slate-200 bg-slate-100 font-semibold text-slate-400 cursor-not-allowed",
          dims
        )}
      >
        Out of stock
      </button>
    );
  }

  if (!item || currentMilli <= 0) {
    const addMilli = product.isLoose ? (selectedQtyMilli ?? stepMilli) : undefined;
    return (
      <button
        type="button"
        aria-label={`Add ${product.name} to cart`}
        onClick={() => {
          add(product.id, undefined, undefined, undefined, product, addMilli);
          show(`${product.name} added to cart`);
        }}
        className={clsx(
          "w-full rounded-xl border border-emerald-600/20 bg-emerald-50 font-extrabold text-emerald-700 transition-all hover:bg-emerald-600 hover:text-white active:scale-95 shadow-2xs",
          dims
        )}
      >
        ADD
      </button>
    );
  }

  const displayQty = product.isLoose
    ? formatLooseQty(currentMilli, product.uom)
    : String(item.quantity);

  return (
    <div
      className={clsx(
        "flex w-full items-center justify-between rounded-xl bg-gradient-to-r from-orange-500 to-amber-600 font-bold text-white shadow-sm",
        dims
      )}
    >
      <button
        type="button"
        aria-label={`Decrease ${product.name} quantity`}
        onClick={() => {
          if (product.isLoose) {
            const nextMilli = currentMilli - stepMilli;
            setQty(product.id, nextMilli > 0 ? nextMilli / MILLI_PER_UNIT : 0, undefined, nextMilli);
          } else {
            setQty(product.id, item.quantity - 1);
          }
        }}
        className="flex h-full flex-1 items-center justify-center transition active:scale-75 hover:bg-black/10 rounded-l-xl"
      >
        <Minus size={size === "sm" ? 13 : 16} />
      </button>
      <span className="tabular-nums font-extrabold px-1 text-xs sm:text-sm whitespace-nowrap">
        {displayQty}
      </span>
      <button
        type="button"
        aria-label={`Increase ${product.name} quantity`}
        onClick={() => {
          const nextMilli = currentMilli + stepMilli;
          if (nextMilli > maxMilli) {
            const availLabel = product.isLoose
              ? formatLooseQty(maxMilli, product.uom)
              : String(Math.floor(maxMilli / MILLI_PER_UNIT));
            show(`Only ${availLabel} in stock`);
            return;
          }
          if (product.isLoose) {
            setQty(product.id, nextMilli / MILLI_PER_UNIT, undefined, nextMilli);
          } else {
            setQty(product.id, item.quantity + 1);
          }
        }}
        className="flex h-full flex-1 items-center justify-center transition active:scale-75 hover:bg-black/10 rounded-r-xl"
      >
        <Plus size={size === "sm" ? 13 : 16} />
      </button>
    </div>
  );
}
