import { useCatalogStore } from "../store/useCatalogStore";
import { useCartStore } from "../store/useCartStore";
import { getProductAvailableStock } from "./format";
import type { Order } from "./types";

export interface ReorderResult {
  addedCount: number;
  skippedCount: number;
}

/**
 * Adds available items from a past order into the active cart while respecting live stock limits.
 */
export async function reorderToCart(order: Order): Promise<ReorderResult> {
  let products = useCatalogStore.getState().products;
  if (products.length === 0) {
    await useCatalogStore.getState().refreshCatalog(false);
    products = useCatalogStore.getState().products;
  }

  const cartStore = useCartStore.getState();
  const currentItems = cartStore.items;
  let addedCount = 0;
  let skippedCount = 0;

  for (const item of order.items || []) {
    const product =
      (item.productId && products.find((p) => p.id === item.productId)) ||
      products.find((p) => p.name.trim().toLowerCase() === item.name.trim().toLowerCase());

    if (!product || !product.isActive) {
      skippedCount += 1;
      continue;
    }
    const availableStock = getProductAvailableStock(product);
    if (availableStock <= 0) {
      skippedCount += 1;
      continue;
    }

    const existing = currentItems.find((c) => c.productId === product.id);
    const nextQty = Math.min(20, availableStock, (existing?.quantity || 0) + item.quantity);
    if (nextQty <= (existing?.quantity || 0)) {
      skippedCount += 1;
      continue;
    }

    cartStore.setQty(product.id, nextQty, product);
    addedCount += 1;
  }

  return { addedCount, skippedCount };
}
