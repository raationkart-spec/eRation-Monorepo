import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { CartItem, Product } from "../lib/types";

interface CartState {
  items: CartItem[];
  setQty: (productId: string, quantity: number, product?: Product, overridePrice?: number) => void;
  add: (productId: string, product?: Product, dealId?: string, overridePrice?: number, bundleId?: string) => void;
  clear: () => void;
  pruneInvalidItems: (validProductIds: string[]) => void;
  syncStockLimits: (products: Product[]) => void;
}

function getMaxAllowedQty(product?: Product): number {
  if (product && typeof product.stockQty === "number") {
    return Math.min(20, Math.max(0, product.stockQty));
  }
  return 20;
}

export const useCartStore = create<CartState>()(
  persist(
    (set) => ({
      items: [],
      setQty: (productId, quantity, product, overridePrice) =>
        set((s) => {
          const existing = s.items.find((i) => i.productId === productId);
          const effectiveProduct = product ?? existing?.product;
          const maxQty = getMaxAllowedQty(effectiveProduct);
          const clampedQty = Math.min(quantity, maxQty);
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
          const maxQty = getMaxAllowedQty(effectiveProduct);
          if (maxQty <= 0) return s;
          if (item) {
            const nextQty = Math.min(maxQty, item.quantity + 1);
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
          return {
            items: [
              ...s.items,
              { productId, quantity: 1, product, dealId, overridePrice, bundleId },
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
            const maxQty = getMaxAllowedQty(liveProd);
            if (maxQty <= 0) {
              changed = true;
              continue;
            }
            const clamped = Math.min(item.quantity, maxQty);
            if (clamped !== item.quantity || item.product?.stockQty !== liveProd.stockQty) {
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
