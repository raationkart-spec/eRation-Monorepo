import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { api } from "../lib/api";
import { DEFAULT_CONFIG } from "../lib/data";
import { useCartStore } from "./useCartStore";
import type { Banner, Bundle, Category, FlashDeal, Product, StoreConfig } from "../lib/types";

const STALE_MS = 60 * 1000; // Background-refresh at most once per 60s unless forced

let inFlightPromise: Promise<void> | null = null;

interface CatalogState {
  categories: Category[];
  products: Product[];
  banners: Banner[];
  flashDeals: FlashDeal[];
  bundles: Bundle[];
  config: StoreConfig;
  minAppVersion: string | null;
  lastFetchedAt: number;
  refreshCatalog: (force?: boolean) => Promise<void>;
}

export function categoryHasProducts(cat: Category, products: Product[]): boolean {
  return products.some(
    (p) =>
      p.isActive &&
      (p.categorySlug === cat.slug ||
        (cat.slug === "fruits-vegetables" && p.categorySlug === "fruits-veg"))
  );
}

export function getNonEmptyCategories(categories: Category[], products: Product[]): Category[] {
  return categories
    .filter((c) => c.isActive && categoryHasProducts(c, products))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export const useCatalogStore = create<CatalogState>()(
  persist(
    (set, get) => ({
      categories: [],
      products: [],
      banners: [],
      flashDeals: [],
      bundles: [],
      config: DEFAULT_CONFIG,
      minAppVersion: null,
      lastFetchedAt: 0,
      refreshCatalog: async (force = false) => {
        const { lastFetchedAt, products } = get();
        const isFresh = products.length > 0 && Date.now() - lastFetchedAt < STALE_MS;
        if (!force && isFresh) return;

        if (inFlightPromise) {
          return inFlightPromise;
        }

        inFlightPromise = (async () => {
          try {
            const [catsRes, bannersRes, prodsRes, dealsRes, bundlesRes, cfgRes] =
              await Promise.all([
                api.getCategories(),
                api.getBanners(),
                api.getProducts({ inStock: false }),
                api.getFlashDeals(),
                api.getBundles(),
                api.getConfigWithMeta(),
              ]);

            set({
              categories: catsRes,
              banners: bannersRes,
              products: prodsRes,
              flashDeals: dealsRes,
              bundles: bundlesRes,
              config: cfgRes.config,
              minAppVersion: cfgRes.minAppVersion,
              lastFetchedAt: Date.now(),
            });
            useCartStore.getState().syncStockLimits(prodsRes);
          } catch (e) {
            console.log("Catalog background refresh error:", e);
          } finally {
            inFlightPromise = null;
          }
        })();

        return inFlightPromise;
      },
    }),
    {
      name: "qc-catalog-cache",
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        categories: state.categories,
        products: state.products,
        banners: state.banners,
        flashDeals: state.flashDeals,
        bundles: state.bundles,
        config: state.config,
        lastFetchedAt: state.lastFetchedAt,
      }),
    }
  )
);
