import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { CartItem, Product } from "../lib/types";
import { getProductMaxCartQty, getProductStep } from "../lib/format";

interface CartState {
  items: CartItem[];
  setQty: (productId: string, quantity: number, product?: Product, overridePrice?: number) => void;
  add: (productId: string, product?: Product, dealId?: string, overridePrice?: number, bundleId?: string) => void;
  clear: () => void;
  pruneInvalidItems: (validProductIds: string[]) => void;
  syncStockLimits: (products: Product[]) => void;
}

function normalizeQty(qty: number, product?: Product): number {
  if (product?.isLoose) {
    return Math.round(qty * 1000) / 1000;
  }
  return Math.round(qty);
}

export const useCartStore = create<CartState>()(
  persist(
    (set) => ({
      items: [],
      setQty: (productId, quantity, product, overridePrice) =>
        set((s) => {
          const existing = s.items.find((i) => i.productId === productId);
          const effectiveProduct = product ?? existing?.product;
          const maxQty = getProductMaxCartQty(effectiveProduct);
          const clampedQty = normalizeQty(Math.min(quantity, maxQty), effectiveProduct);
          if (clampedQty <= 0)
            return { items: s.items.filter((i) => i.productId !== productId) };
          return {
            items: existing
              ? s.items.map((i) =>
                  i.productId === productId
                    ? {
                        ...i,
                        quantity: clampedQty,
                        product: effectiveProduct,
                        overridePrice: overridePrice ?? i.overridePrice,
                      }
                    : i
                )
              : [...s.items, { productId, quantity: clampedQty, product, overridePrice }],
          };
        }),
      add: (productId, product, dealId, overridePrice, bundleId) =>
        set((s) => {
          const item = s.items.find((i) => i.productId === productId);
          const effectiveProduct = product ?? item?.product;
          const maxQty = getProductMaxCartQty(effectiveProduct);
          const step = getProductStep(effectiveProduct);
          if (maxQty <= 0) return s;
          if (item) {
            const nextQty = normalizeQty(Math.min(maxQty, item.quantity + step), effectiveProduct);
            return {
              items: s.items.map((i) =>
                i.productId === productId
                  ? {
                      ...i,
                      quantity: nextQty,
                      product: effectiveProduct,
                      dealId: dealId ?? i.dealId,
                      overridePrice: overridePrice ?? i.overridePrice,
                      bundleId: bundleId ?? i.bundleId,
                    }
                  : i
              ),
            };
          }
          const initialQty = normalizeQty(Math.min(maxQty, step), effectiveProduct);
          return {
            items: [
              ...s.items,
              { productId, quantity: initialQty, product, dealId, overridePrice, bundleId },
            ],
          };
        }),
      clear: () => set({ items: [] }),
      pruneInvalidItems: (validProductIds) =>
        set((s) => ({
          items: s.items.filter((i) => validProductIds.includes(i.productId)),
        })),
      syncStockLimits: (products) =>
        set((s) => {
          if (!products.length || !s.items.length) return s;
          const map = new Map(products.map((p) => [p.id, p]));
          let changed = false;
          const nextItems: CartItem[] = [];
          for (const item of s.items) {
            const liveProd = map.get(item.productId);
            if (!liveProd || !liveProd.isActive) {
              // Product was deleted or deactivated in Admin — remove stale item so checkout never fails
              changed = true;
              continue;
            }
            const maxQty = getProductMaxCartQty(liveProd);
            if (maxQty <= 0) {
              changed = true;
              continue;
            }
            const clamped = normalizeQty(Math.min(item.quantity, maxQty), liveProd);
            if (
              clamped !== item.quantity ||
              item.product?.stockQty !== liveProd.stockQty ||
              item.product?.stockMilli !== liveProd.stockMilli
            ) {
              changed = true;
              nextItems.push({ ...item, quantity: clamped, product: liveProd });
            } else {
              nextItems.push(item);
            }
          }
          return changed ? { items: nextItems } : s;
        }),
    }),
    {
      name: "qc-cart-mobile",
      storage: createJSONStorage(() => AsyncStorage),
      version: 2,
      migrate: (persistedState: any, version: number) => {
        if (version < 2) {
          return { items: [] };
        }
        return persistedState as CartState;
      },
    }
  )
);
