"use client";
import { availableStockMilli, withLegacyStock, MILLI_PER_UNIT } from "@/lib/inventory/quantity";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  CATEGORIES,
  DEFAULT_CONFIG,
  SERVICEABLE_PINCODES,
} from "./data";
import type {
  Address,
  Banner,
  CartItem,
  Category,
  Coupon,
  FlashDeal,
  Order,
  OrderStatus,
  Product,
  User,
} from "./types";

// ─────────────────────────────────────────────────────────────
// AUTH — synced from NextAuth session via AuthSync.
// ─────────────────────────────────────────────────────────────
interface AuthState {
  user: User | null;
  tokenBalance: number;
  setTokenBalance: (n: number) => void;
  setUser: (user: User | null) => void;
  loginWithEmail: (email: string) => void;
  loginAsAdmin: (email: string) => void;
  logout: () => void;
  updateName: (name: string) => void;
  setEmail: (email: string) => void;
}

export const useAuth = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      tokenBalance: 0,
      setTokenBalance: (tokenBalance) => set({ tokenBalance }),
      setUser: (user) => set({ user }),
      loginWithEmail: (email) =>
        set({
          user: {
            id: "u_" + Date.now(),
            name: email.split("@")[0],
            email,
            role: "CUSTOMER",
          },
        }),
      loginAsAdmin: (email) =>
        set({
          user: {
            id: "admin_demo",
            name: "Store Admin",
            email,
            role: "ADMIN",
          },
        }),
      logout: () => set({ user: null }),
      updateName: (name) =>
        set((s) => (s.user ? { user: { ...s.user, name } } : s)),
      setEmail: (email) =>
        set((s) => (s.user ? { user: { ...s.user, email } } : s)),
    }),
    { name: "qc-auth" }
  )
);

// ─────────────────────────────────────────────────────────────
// CATALOG — mutable copies so admin edits reflect on storefront.
// ─────────────────────────────────────────────────────────────
interface CatalogState {
  products: Product[];
  categories: Category[];
  banners: Banner[];
  config: typeof DEFAULT_CONFIG;
  pincodes: string[];
  coupons: Coupon[];
  flashDeals: FlashDeal[];
  setFlashDeals: (d: FlashDeal[]) => void;
  upsertProduct: (p: Product) => void;
  bulkUpsertProducts: (products: Product[]) => void;
  deleteProduct: (id: string) => void;
  adjustStock: (id: string, changeQty: number) => void;
  upsertCategory: (c: Category) => void;
  deleteCategory: (id: string) => void;
  upsertBanner: (b: Banner) => void;
  deleteBanner: (id: string) => void;
  upsertCoupon: (c: Coupon) => void;
  deleteCoupon: (id: string) => void;
  setConfig: (c: Partial<typeof DEFAULT_CONFIG>) => void;
  setProducts: (p: Product[]) => void;
  mergeProducts: (p: Product[]) => void;
  setCategories: (c: Category[]) => void;
  setBanners: (b: Banner[]) => void;
  setPincodesFull: (codes: string[]) => void;
  setCoupons: (c: Coupon[]) => void;
  addPincodes: (codes: string[]) => void;
  removePincode: (code: string) => void;
  resetCatalog: () => void;
}

export const INITIAL_COUPONS: Coupon[] = [
  {
    id: "c_welcome20",
    code: "WELCOME20",
    description: "20% off on your first order above ₹299",
    discountType: "PERCENTAGE",
    discountValue: 20,
    minOrderValue: 29900,
    maxDiscount: 10000,
    usedCount: 14,
    isActive: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "c_flat50",
    code: "QUICK50",
    description: "Flat ₹50 off on orders above ₹499",
    discountType: "FLAT",
    discountValue: 5000,
    minOrderValue: 49900,
    usedCount: 28,
    isActive: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
];

export const useCatalog = create<CatalogState>()((set) => ({
  products: [],
  categories: CATEGORIES,
  banners: [],
  config: DEFAULT_CONFIG,
  pincodes: SERVICEABLE_PINCODES,
  coupons: INITIAL_COUPONS,
  flashDeals: [],
  setFlashDeals: (flashDeals) => set({ flashDeals }),
      upsertProduct: (p) =>
        set((s) => {
          const imageUrls = Array.isArray(p.imageUrls) && p.imageUrls.length > 0
            ? p.imageUrls
            : p.imageUrl ? [p.imageUrl] : [];
          const imageUrl = imageUrls.length > 0 ? imageUrls[0] : (p.imageUrl || null);
          const norm: Product = {
            ...p,
            imageUrls,
            imageUrl,
            image: imageUrl,
            images: imageUrls,
          };
          const exists = s.products.some((x) => x.id === norm.id);
          return {
            products: exists
              ? s.products.map((x) => (x.id === norm.id ? norm : x))
              : [...s.products, norm],
          };
        }),
      bulkUpsertProducts: (incoming) =>
        set((s) => {
          const byId = new Map(s.products.map((p) => [p.id, p]));
          const bySlug = new Map(s.products.map((p) => [p.slug, p]));
          incoming.forEach((p) => {
            const existingId = p.id ? byId.get(p.id)?.id : bySlug.get(p.slug)?.id;
            const finalId =
              existingId ||
              p.id ||
              "imp_" + Date.now() + Math.random().toString(36).substring(2, 7);
            const imageUrls = Array.isArray(p.imageUrls) && p.imageUrls.length > 0
              ? p.imageUrls
              : p.imageUrl ? [p.imageUrl] : [];
            const imageUrl = imageUrls.length > 0 ? imageUrls[0] : (p.imageUrl || null);
            const norm: Product = {
              ...p,
              id: finalId,
              imageUrls,
              imageUrl,
              image: imageUrl,
              images: imageUrls,
            };
            byId.set(finalId, norm);
          });
          return { products: Array.from(byId.values()) };
        }),
      deleteProduct: (id) =>
        set((s) => ({
          products: s.products.map((x) =>
            x.id === id ? { ...x, isActive: false } : x
          ),
        })),
      adjustStock: (id, changeQty) =>
        set((s) => ({
          products: s.products.map((x) =>
            x.id === id
              ? withLegacyStock({ ...x, stockMilli: Math.max(0, availableStockMilli(x) + changeQty * MILLI_PER_UNIT) })
              : x
          ),
        })),
      upsertCategory: (c) =>
        set((s) => {
          const exists = s.categories.some((x) => x.id === c.id);
          return {
            categories: exists
              ? s.categories.map((x) => (x.id === c.id ? c : x))
              : [...s.categories, c],
          };
        }),
      deleteCategory: (id) =>
        set((s) => ({ categories: s.categories.filter((x) => x.id !== id) })),
      upsertBanner: (b) =>
        set((s) => {
          const exists = s.banners.some((x) => x.id === b.id);
          return {
            banners: exists
              ? s.banners.map((x) => (x.id === b.id ? b : x))
              : [...s.banners, b],
          };
        }),
      deleteBanner: (id) =>
        set((s) => ({ banners: s.banners.filter((x) => x.id !== id) })),
      upsertCoupon: (c) =>
        set((s) => {
          const exists = (s.coupons || []).some((x) => x.id === c.id);
          return {
            coupons: exists
              ? s.coupons.map((x) => (x.id === c.id ? c : x))
              : [...(s.coupons || []), c],
          };
        }),
      deleteCoupon: (id) =>
        set((s) => ({ coupons: (s.coupons || []).filter((x) => x.id !== id) })),
      setConfig: (c) => set((s) => ({ config: { ...s.config, ...c } })),
      setProducts: (products) => set({ products }),
      mergeProducts: (incoming) =>
        set((s) => {
          if (incoming.length === 0) return s;
          const byId = new Map(s.products.map((p) => [p.id, p]));
          for (const p of incoming) {
            byId.set(p.id, p);
          }
          return { products: Array.from(byId.values()) };
        }),
      setCategories: (categories) => set({ categories }),
      setBanners: (banners) => set({ banners }),
      setPincodesFull: (pincodes) => set({ pincodes }),
      setCoupons: (coupons) => set({ coupons }),
      addPincodes: (codes) =>
        set((s) => ({
          pincodes: Array.from(new Set([...s.pincodes, ...codes])),
        })),
      removePincode: (code) =>
        set((s) => ({ pincodes: s.pincodes.filter((x) => x !== code) })),
      resetCatalog: () =>
        set({
          products: [],
          categories: CATEGORIES,
          banners: [],
          config: DEFAULT_CONFIG,
          pincodes: SERVICEABLE_PINCODES,
          coupons: INITIAL_COUPONS,
          flashDeals: [],
        }),
}));

// ─────────────────────────────────────────────────────────────
// CART
// ─────────────────────────────────────────────────────────────
interface CartState {
  items: CartItem[];
  setQty: (productId: string, quantity: number, overridePrice?: number, qtyMilli?: number) => void;
  add: (
    productId: string,
    dealId?: string,
    overridePrice?: number,
    bundleId?: string,
    productSnapshot?: Product,
    qtyMilli?: number
  ) => void;
  refreshSnapshots: (products: Product[]) => void;
  clear: () => void;
}

export const useCart = create<CartState>()(
  persist(
    (set) => ({
      items: [],
      setQty: (productId, quantity, overridePrice, qtyMilli) =>
        set((s) => {
          if (quantity <= 0 || (qtyMilli !== undefined && qtyMilli <= 0)) {
            return { items: s.items.filter((i) => i.productId !== productId) };
          }
          const exists = s.items.some((i) => i.productId === productId);
          return {
            items: exists
              ? s.items.map((i) =>
                  i.productId === productId
                    ? {
                        ...i,
                        quantity,
                        ...(qtyMilli !== undefined ? { qtyMilli } : {}),
                        overridePrice: overridePrice ?? i.overridePrice,
                      }
                    : i
                )
              : [...s.items, { productId, quantity, qtyMilli, overridePrice }],
          };
        }),
      add: (productId, dealId, overridePrice, bundleId, productSnapshot, qtyMilli) =>
        set((s) => {
          const item = s.items.find((i) => i.productId === productId);
          if (item) {
            const isLoose = Boolean(productSnapshot?.isLoose ?? item.productSnapshot?.isLoose);
            if (isLoose) {
              const step = productSnapshot?.qtyStepMilli || item.productSnapshot?.qtyStepMilli || 250;
              const nextMilli = Math.min(20_000, (item.qtyMilli ?? item.quantity * 1000) + (qtyMilli ?? step));
              return {
                items: s.items.map((i) =>
                  i.productId === productId
                    ? {
                        ...i,
                        qtyMilli: nextMilli,
                        quantity: nextMilli / 1000,
                        dealId: dealId ?? i.dealId,
                        overridePrice: overridePrice ?? i.overridePrice,
                        bundleId: bundleId ?? i.bundleId,
                        productSnapshot: productSnapshot ?? i.productSnapshot,
                      }
                    : i
                ),
              };
            }
            return {
              items: s.items.map((i) =>
                i.productId === productId
                  ? {
                      ...i,
                      quantity: Math.min(20, i.quantity + 1),
                      dealId: dealId ?? i.dealId,
                      overridePrice: overridePrice ?? i.overridePrice,
                      bundleId: bundleId ?? i.bundleId,
                      productSnapshot: productSnapshot ?? i.productSnapshot,
                    }
                  : i
              ),
            };
          }
          const initialMilli = qtyMilli ?? (productSnapshot?.isLoose ? (productSnapshot.qtyStepMilli || 250) : undefined);
          const initialQty = initialMilli !== undefined ? initialMilli / 1000 : 1;
          return {
            items: [
              ...s.items,
              {
                productId,
                quantity: initialQty,
                ...(initialMilli !== undefined ? { qtyMilli: initialMilli } : {}),
                dealId,
                overridePrice,
                bundleId,
                productSnapshot,
              },
            ],
          };
        }),
      refreshSnapshots: (products) =>
        set((s) => {
          if (products.length === 0) return s;
          const byId = new Map(products.map((p) => [p.id, p]));
          return {
            items: s.items.map((i) => {
              const fresh = byId.get(i.productId);
              return fresh ? { ...i, productSnapshot: fresh } : i;
            }),
          };
        }),
      clear: () => set({ items: [] }),
    }),
    { name: "qc-cart" }
  )
);

// ─────────────────────────────────────────────────────────────
// SHOP — addresses + orders + applied coupon
// ─────────────────────────────────────────────────────────────
interface ShopState {
  addresses: Address[];
  orders: Order[];
  appliedCoupon: { code: string; discount: number } | null;
  setAppliedCoupon: (coupon: { code: string; discount: number } | null) => void;
  addAddress: (a: Omit<Address, "id">) => Address;
  updateAddress: (a: Address) => void;
  deleteAddress: (id: string) => void;
  setDefaultAddress: (id: string) => void;
  setAddresses: (addresses: Address[]) => void;
  pushAddress: (a: Address) => void;
  addOrder: (o: Order) => void;
  upsertOrder: (o: Order) => void;
  updateOrderStatus: (id: string, status: OrderStatus, note?: string) => void;
  cancelOrder: (id: string) => void;
}

export const seedAddress: Address = {
  id: "addr_demo",
  label: "Home",
  name: "Demo Shopper",
  phone: "9000000000",
  line1: "142, Hill Cart Road",
  line2: "Pradhan Nagar",
  landmark: "Near Air View Complex",
  city: "Siliguri",
  state: "West Bengal",
  pincode: "734001",
  isDefault: true,
};

export const useShop = create<ShopState>()(
  persist(
    (set) => ({
      addresses: [seedAddress],
      orders: [],
      appliedCoupon: null,
      setAppliedCoupon: (appliedCoupon) => set({ appliedCoupon }),
      addAddress: (a) => {
        const addr: Address = { ...a, id: "addr_" + Date.now() };
        set((s) => ({
          addresses: addr.isDefault
            ? [
                ...s.addresses.map((x) => ({ ...x, isDefault: false })),
                addr,
              ]
            : [...s.addresses, addr],
        }));
        return addr;
      },
      updateAddress: (a) =>
        set((s) => ({
          addresses: s.addresses.map((x) => (x.id === a.id ? a : x)),
        })),
      deleteAddress: (id) =>
        set((s) => ({ addresses: s.addresses.filter((x) => x.id !== id) })),
      setDefaultAddress: (id) =>
        set((s) => ({
          addresses: s.addresses.map((x) => ({
            ...x,
            isDefault: x.id === id,
          })),
        })),
      setAddresses: (addresses) =>
        set({
          addresses: (Array.isArray(addresses) ? addresses : []).filter(
            (x): x is Address => Boolean(x && x.id)
          ),
        }),
      pushAddress: (addr) => {
        if (!addr || !addr.id) return;
        set((s) => {
          const clean = (s.addresses || []).filter(
            (x): x is Address => Boolean(x && x.id)
          );
          return {
            addresses: addr.isDefault
              ? [...clean.map((x) => ({ ...x, isDefault: false })), addr]
              : [...clean, addr],
          };
        });
      },
      addOrder: (o) => set((s) => ({ orders: [o, ...s.orders] })),
      upsertOrder: (o) =>
        set((s) => {
          const exists = s.orders.some((x) => x.id === o.id);
          return {
            orders: exists
              ? s.orders.map((x) => (x.id === o.id ? o : x))
              : [o, ...s.orders],
          };
        }),
      updateOrderStatus: (id, status, note) =>
        set((s) => ({
          orders: s.orders.map((o) =>
            o.id === id
              ? {
                  ...o,
                  status,
                  deliveredAt:
                    status === "DELIVERED"
                      ? new Date().toISOString()
                      : o.deliveredAt,
                  paymentStatus:
                    status === "DELIVERED" ? "COLLECTED" : o.paymentStatus,
                  statusHistory: [
                    ...o.statusHistory,
                    { status, note, at: new Date().toISOString() },
                  ],
                }
              : o
          ),
        })),
      cancelOrder: (id) =>
        set((s) => ({
          orders: s.orders.map((o) =>
            o.id === id && o.status === "PLACED"
              ? {
                  ...o,
                  status: "CANCELLED",
                  statusHistory: [
                    ...o.statusHistory,
                    {
                      status: "CANCELLED",
                      note: "Cancelled by customer",
                      at: new Date().toISOString(),
                    },
                  ],
                }
              : o
          ),
        })),
    }),
    {
      name: "qc-shop",
      onRehydrateStorage: () => (state) => {
        if (state && (!state.addresses || state.addresses.length === 0)) {
          state.addresses = [seedAddress];
        }
      },
    }
  )
);

export { makeOrderNumber } from "./orderNumber";

// ─────────────────────────────────────────────────────────────
// LOCATION — Pincode auto-detection & location management
// ─────────────────────────────────────────────────────────────
interface LocationState {
  pincode: string;
  city: string;
  isDetecting: boolean;
  setPincode: (pincode: string, city?: string) => void;
  detectLocation: () => Promise<{ pincode: string; city: string } | null>;
}

export const useLocation = create<LocationState>()(
  persist(
    (set) => ({
      pincode: "734001",
      city: "Siliguri",
      isDetecting: false,
      setPincode: (pincode, city = "Siliguri Area") => set({ pincode, city }),
      detectLocation: async () => {
        set({ isDetecting: true });
        return new Promise((resolve) => {
          if (typeof window === "undefined" || !navigator.geolocation) {
            set({ isDetecting: false });
            resolve(null);
            return;
          }
          navigator.geolocation.getCurrentPosition(
            async (pos) => {
              try {
                const res = await fetch(
                  `https://nominatim.openstreetmap.org/reverse?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}&format=json`
                );
                const data = await res.json();
                const postcode = data.address?.postcode?.replace(/\s/g, "");
                const city =
                  data.address?.city ||
                  data.address?.town ||
                  data.address?.suburb ||
                  data.address?.state ||
                  "Siliguri";
                const finalPin = postcode && /^\d{6}$/.test(postcode) ? postcode : "734001";
                set({ pincode: finalPin, city, isDetecting: false });
                resolve({ pincode: finalPin, city });
              } catch {
                set({ pincode: "734001", city: "Siliguri", isDetecting: false });
                resolve({ pincode: "734001", city: "Siliguri" });
              }
            },
            () => {
              set({ isDetecting: false });
              resolve(null);
            },
            { timeout: 8000 }
          );
        });
      },
    }),
    { name: "qc-location" }
  )
);

