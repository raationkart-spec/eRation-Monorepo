import AsyncStorage from "@react-native-async-storage/async-storage";
import { BANNERS, CATEGORIES, DEFAULT_CONFIG, INITIAL_COUPONS, PRODUCTS, SERVICEABLE_PINCODES } from "./data";
import type { Address, Banner, Bundle, Category, Coupon, DeliverySlot, FlashDeal, Order, Product, SavedList, StoreConfig } from "./types";

const CACHE_PREFIX = "qc_api_swr_v1:";

async function readSwrCache<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function writeSwrCache<T>(key: string, value: T): Promise<void> {
  try {
    await AsyncStorage.setItem(CACHE_PREFIX + key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

const getApiBaseUrl = (): string => {
  const envUrl = process.env.EXPO_PUBLIC_API_URL;
  if (envUrl && typeof envUrl === "string" && envUrl !== "undefined" && envUrl !== "null" && envUrl.startsWith("http")) {
    return envUrl.replace(/\/$/, "");
  }
  return "https://quickcart-nu-nine.vercel.app";
};

export const API_BASE_URL = getApiBaseUrl();

function fromServerAddress(a: any): Address {
  return {
    id: a.id,
    label: a.label ?? undefined,
    name: a.name,
    phone: a.phone,
    line1: a.line1,
    line2: a.line2 ?? undefined,
    landmark: a.landmark ?? undefined,
    city: a.city,
    state: a.state,
    pincode: a.pincode,
    isDefault: Boolean(a.isDefault),
  };
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 15000): Promise<Response> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timeoutId: any;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      controller?.abort();
      reject(new Error(`Request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    const fetchPromise = fetch(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {}),
      headers: {
        "Content-Type": "application/json",
        ...options.headers,
      },
    });
    const response = await Promise.race([fetchPromise, timeoutPromise]);
    return response;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

export const api = {
  /**
   * Fetch store configuration
   */
  async getConfig(): Promise<StoreConfig> {
    const { config } = await this.getConfigWithMeta();
    return config;
  },

  async getConfigWithMeta(): Promise<{ config: StoreConfig; minAppVersion: string | null }> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/config`);
      if (res.ok) {
        const data = await res.json();
        return {
          config: data.config || DEFAULT_CONFIG,
          minAppVersion: typeof data.minAppVersion === "string" ? data.minAppVersion : null,
        };
      }
    } catch (e) {
      console.log("API config fetch fallback:", e);
    }
    return { config: DEFAULT_CONFIG, minAppVersion: null };
  },

  /**
   * Fetch categories with automatic deduplication by name
   */
  async getCategories(): Promise<Category[]> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/categories`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.categories) && data.categories.length > 0) {
          const seenNames = new Set<string>();
          const uniqueCats: Category[] = [];

          for (const cat of data.categories) {
            const normName = cat.name.trim().toLowerCase();
            if (!seenNames.has(normName)) {
              seenNames.add(normName);
              uniqueCats.push(cat);
            }
          }
          return uniqueCats;
        }
      }
    } catch (e) {
      console.log("API categories fetch fallback:", e);
    }
    return CATEGORIES;
  },

  /**
   * Fetch promotional banners
   */
  async getBanners(): Promise<Banner[]> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/banners`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.banners)) {
          return data.banners;
        }
      }
    } catch (e) {
      console.log("API banners fetch fallback:", e);
    }
    return [];
  },

  /**
   * Fetch paginated products (cursor-based) with AsyncStorage SWR cache for cold start
   */
  async getProductsPage(params?: {
    category?: string;
    q?: string;
    search?: string;
    inStock?: boolean;
    limit?: number;
    cursor?: string | null;
  }): Promise<{ products: Product[]; nextCursor: string | null; hasMore: boolean }> {
    const query = new URLSearchParams();
    if (params?.category) {
      let catSlug = params.category;
      if (catSlug === "fruits-veg") catSlug = "fruits-vegetables";
      query.append("category", catSlug);
    }
    const q = (params?.q ?? params?.search ?? "").trim();
    if (q) query.append("q", q);
    if (params?.inStock) query.append("inStock", "true");
    if (params?.limit) query.append("limit", String(params.limit));
    if (params?.cursor) query.append("cursor", params.cursor);

    const qs = query.toString();
    const cacheKey = `products:${qs}`;

    try {
      const url = `${API_BASE_URL}/api/products${qs ? `?${qs}` : ""}`;
      const res = await fetchWithTimeout(url);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.products)) {
          const result = {
            products: data.products as Product[],
            nextCursor: (data.nextCursor ?? null) as string | null,
            hasMore: Boolean(data.hasMore),
          };
          if (!params?.cursor && !q) {
            void writeSwrCache(cacheKey, result);
          }
          return result;
        }
      }
    } catch (e) {
      console.log("API products page fetch fallback:", e);
    }

    if (!params?.cursor && !q) {
      const cached = await readSwrCache<{
        products: Product[];
        nextCursor: string | null;
        hasMore: boolean;
      }>(cacheKey);
      if (cached) return cached;
    }
    return { products: [], nextCursor: null, hasMore: false };
  },

  /**
   * Fetch products (legacy / unpaginated convenience wrapper)
   */
  async getProducts(params?: { category?: string; search?: string; q?: string; inStock?: boolean }): Promise<Product[]> {
    const page = await this.getProductsPage(params);
    return page.products;
  },

  /**
   * Fetch flash deals
   */
  async getFlashDeals(): Promise<FlashDeal[]> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/flash-deals`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.deals)) {
          return data.deals;
        }
      }
    } catch (e) {
      console.log("API flash deals fetch fallback:", e);
    }
    return [];
  },

  /**
   * Fetch bundles
   */
  async getBundles(): Promise<Bundle[]> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/bundles`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.bundles)) {
          return data.bundles;
        }
      }
    } catch (e) {
      console.log("API bundles fetch fallback:", e);
    }
    return [];
  },

  /**
   * Fetch active coupons
   */
  async getCoupons(): Promise<Coupon[]> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/coupons`);
      if (res.ok) {
        const data = await res.json();
        // Public endpoint returns a bare array of advertised coupons (older servers wrapped it).
        const list = Array.isArray(data) ? data : data.coupons;
        if (Array.isArray(list) && list.length > 0) {
          return list.map((c: Coupon) => ({ ...c, id: c.id ?? c.code, usedCount: c.usedCount ?? 0, isActive: c.isActive ?? true }));
        }
      }
    } catch (e) {
      console.log("API coupons fetch fallback:", e);
    }
    return INITIAL_COUPONS;
  },

  /**
   * Send OTP for Email / Phone authentication
   */
  async sendOtp(email: string): Promise<{ success: boolean; message?: string; devOtp?: string; error?: string }> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/auth/send-otp`, {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      if (res.ok) {
        const data = await res.json();
        return { success: true, message: data.message, devOtp: data.devOtp };
      }
      const errData = await res.json().catch(() => ({}));
      return { success: false, error: errData.error || errData.message || "Failed to send OTP", message: errData.message };
    } catch (e: any) {
      return { success: false, error: e.message || "Network error sending OTP", message: e.message };
    }
  },

  /**
   * Verify OTP
   */
  async verifyOtp(email: string, code: string): Promise<{ success: boolean; token?: string; user?: any; error?: string }> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/auth/verify-otp`, {
        method: "POST",
        body: JSON.stringify({ email, otp: code }),
      });
      if (res.ok) {
        const data = await res.json();
        return { success: true, token: data.token, user: data.user };
      }
      const errData = await res.json().catch(() => ({}));
      return { success: false, error: errData.error || errData.message || "Invalid OTP code" };
    } catch (e: any) {
      return { success: false, error: e.message || "Network error verifying OTP" };
    }
  },

  /**
   * Native Google Sign-In verification with Next.js backend
   */
  async googleNativeLogin(idToken: string): Promise<{ success: boolean; token?: string; user?: any; error?: string }> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/auth/google-native`, {
        method: "POST",
        body: JSON.stringify({ idToken }),
      });
      if (res.ok) {
        const data = await res.json();
        return { success: true, token: data.token, user: data.user };
      }
      const errData = await res.json().catch(() => ({}));
      return { success: false, error: errData.error || "Failed to authenticate with Google" };
    } catch (e: any) {
      return { success: false, error: e.message || "Network error during Google sign in" };
    }
  },

  /**
   * Truecaller 1-Tap Login verification with Next.js backend
   */
  async truecallerLogin(
    authorizationCode: string,
    codeVerifier: string
  ): Promise<{ success: boolean; token?: string; user?: any; error?: string }> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/auth/truecaller`, {
        method: "POST",
        body: JSON.stringify({
          authorizationCode,
          codeVerifier,
          clientId: "vehpunfwibqmwezricdesqmr9eet09qgwrnyzekapgi",
        }),
      });
      if (res.ok) {
        const data = await res.json();
        return { success: true, token: data.token, user: data.user };
      }
      const errData = await res.json().catch(() => ({}));
      return { success: false, error: errData.error || "Failed to authenticate with Truecaller" };
    } catch (e: any) {
      return { success: false, error: e.message || "Network error during Truecaller sign in" };
    }
  },

  /**
   * Create an order
   */
  async createOrder(
    orderPayload: Partial<Order> & { tokensToRedeem?: number; idempotencyKey?: string; slotId?: string | null },
    authToken?: string | null
  ): Promise<{ success: boolean; status?: number; orderId?: string; orderNumber?: string; tokensEarned?: number; error?: string }> {
    try {
      const headers: Record<string, string> = {};
      if (orderPayload.idempotencyKey) {
        headers["Idempotency-Key"] = orderPayload.idempotencyKey;
      }
      if (authToken) {
        headers["Authorization"] = `Bearer ${authToken}`;
      }

      const attemptPost = () =>
        fetchWithTimeout(
          `${API_BASE_URL}/api/orders`,
          {
            method: "POST",
            headers,
            body: JSON.stringify(orderPayload),
          },
          18000
        );

      let res: Response;
      try {
        res = await attemptPost();
      } catch (firstErr: any) {
        // Safe automatic retry on timeout when an Idempotency-Key is present (zero duplicate risk)
        if (orderPayload.idempotencyKey && String(firstErr?.message || "").includes("timed out")) {
          res = await attemptPost();
        } else {
          throw firstErr;
        }
      }

      if (res.ok) {
        const data = await res.json();
        return {
          success: true,
          orderId: data.order?.id || data.orderId || data.id,
          orderNumber: data.order?.orderNumber || data.orderNumber,
          tokensEarned: data.tokensEarned ?? data.order?.tokensEarned,
        };
      }
      const errData = await res.json().catch(() => ({}));
      return { success: false, status: res.status, error: errData.message || errData.error || "Failed to place order" };
    } catch (e: any) {
      return { success: false, error: e.message || "Network error. Please try again." };
    }
  },

  /**
   * Saved addresses, synced to the account (mobile Bearer JWT).
   * Each call returns null on network/server failure so the caller can keep its local copy.
   */
  async fetchAddresses(authToken: string): Promise<Address[] | null> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/addresses`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) return null;
      const data = await res.json();
      return Array.isArray(data.addresses) ? data.addresses.map(fromServerAddress) : null;
    } catch {
      return null;
    }
  },

  async saveAddress(authToken: string, address: Partial<Address> & { id?: string }, create: boolean): Promise<Address | null> {
    try {
      const { id, ...fields } = address;
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/addresses`, {
        method: create ? "POST" : "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
        body: JSON.stringify(create ? fields : { id, ...fields }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data.address ? fromServerAddress(data.address) : null;
    } catch {
      return null;
    }
  },

  async removeAddress(authToken: string, id: string): Promise<boolean> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/addresses?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  /**
   * Fetch user's token balance (requires the signed mobile Bearer JWT)
   */
  async getTokenBalance(authToken?: string | null): Promise<number> {
    if (!authToken) return 0;
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/tokens`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        return data.tokenBalance ?? 0;
      }
    } catch (e) {
      console.log("API getTokenBalance fallback:", e);
    }
    return 0;
  },

  /**
   * Fetch the signed-in user's orders (requires the signed mobile Bearer JWT)
   */
  async getOrders(authToken?: string | null): Promise<Order[]> {
    if (!authToken) return [];
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/orders`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.orders)) {
          return data.orders;
        }
      }
    } catch (e) {
      console.log("API getOrders fallback:", e);
    }
    return [];
  },

  /**
   * Check order status by ID (requires the signed mobile Bearer JWT)
   */
  async getOrder(orderId: string, authToken?: string | null): Promise<Order | null> {
    if (!authToken) return null;
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/orders/${encodeURIComponent(orderId)}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        return data.order || data;
      }
    } catch (e) {
      console.log("API getOrder fallback:", e);
    }
    return null;
  },

  /**
   * Cancel order by ID
   */
  async cancelOrder(
    orderId: string,
    email?: string | null,
    phone?: string | null,
    authToken?: string | null
  ): Promise<{ success: boolean; order?: Order; error?: string }> {
    try {
      const headers: Record<string, string> = {};
      if (authToken) {
        headers["Authorization"] = `Bearer ${authToken}`;
      }
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/orders/${orderId}/cancel`, {
        method: "POST",
        headers,
        body: JSON.stringify({ email, phone }),
      });
      const data = await res.json();
      if (res.ok) {
        return { success: true, order: data.order };
      }
      return { success: false, error: data.error || "Failed to cancel order" };
    } catch (e: any) {
      return { success: false, error: e.message || "Network error while cancelling order" };
    }
  },

  /**
   * Lookup product by barcode or itemCode using signed mobile Bearer JWT
   */
  async getProductByBarcode(code: string, authToken?: string | null): Promise<Product | null> {
    try {
      const headers: Record<string, string> = {};
      if (authToken) {
        headers["Authorization"] = `Bearer ${authToken}`;
      }
      const res = await fetchWithTimeout(
        `${API_BASE_URL}/api/products/barcode/${encodeURIComponent(code)}`,
        { headers }
      );
      if (res.ok) {
        const data = await res.json();
        return data.product || null;
      }
      if (res.status === 404) {
        return null;
      }
    } catch (e) {
      console.log("API getProductByBarcode fallback:", e);
    }
    return null;
  },

  /** DPDP/Play Store account deletion (anonymises the account server-side). */
  async deleteAccount(authToken: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/delete`, {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      const data = await res.json().catch(() => ({}));
      return res.ok ? { success: true } : { success: false, error: data.error };
    } catch {
      return { success: false, error: "Network error. Please try again." };
    }
  },

  /**
   * Update user display name in backend database
   */
  async updateProfileName(
    name: string,
    authToken?: string | null
  ): Promise<{ success: boolean; name?: string; error?: string }> {
    try {
      const headers: Record<string, string> = {};
      if (authToken) {
        headers["Authorization"] = `Bearer ${authToken}`;
      }
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/profile`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ name }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        return { success: true, name: data.user?.name || name };
      }
      return { success: false, error: data.error || "Failed to update name" };
    } catch (e: any) {
      return { success: false, error: e.message || "Network error updating name" };
    }
  },

  /**
   * Fetch next 3 days of available delivery slots
   */
  async getDeliverySlots(): Promise<DeliverySlot[]> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/delivery-slots`);
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data.slots) ? data.slots : [];
      }
    } catch (e) {
      console.log("API getDeliverySlots fallback:", e);
    }
    return [];
  },

  async getLists(authToken?: string | null): Promise<SavedList[]> {
    if (!authToken) return [];
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/lists`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data.lists) ? data.lists : [];
      }
    } catch (e) {
      console.log("API getLists fallback:", e);
    }
    return [];
  },

  async createList(
    payload: { name?: string; orderId?: string; items?: { productId: string; qtyMilli: number }[]; isDefault?: boolean },
    authToken?: string | null
  ): Promise<{ success: boolean; list?: SavedList; error?: string }> {
    if (!authToken) return { success: false, error: "Sign in required" };
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/lists`, {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return { success: true, list: data.list };
      return { success: false, error: data.error || "Failed to create list" };
    } catch (e: any) {
      return { success: false, error: e.message || "Network error" };
    }
  },

  async renameList(
    listId: string,
    name: string,
    authToken?: string | null
  ): Promise<{ success: boolean; list?: SavedList; error?: string }> {
    if (!authToken) return { success: false, error: "Sign in required" };
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/lists/${listId}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ name }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return { success: true, list: data.list };
      return { success: false, error: data.error || "Failed to rename list" };
    } catch (e: any) {
      return { success: false, error: e.message || "Network error" };
    }
  },

  async deleteList(listId: string, authToken?: string | null): Promise<boolean> {
    if (!authToken) return false;
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/lists/${listId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  async upsertListItem(
    listId: string,
    productId: string,
    qtyMilli: number,
    authToken?: string | null
  ): Promise<boolean> {
    if (!authToken) return false;
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/lists/${listId}/items`, {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ productId, qtyMilli }),
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  async removeListItem(
    listId: string,
    productId: string,
    authToken?: string | null
  ): Promise<boolean> {
    if (!authToken) return false;
    try {
      const res = await fetchWithTimeout(
        `${API_BASE_URL}/api/user/lists/${listId}/items?productId=${encodeURIComponent(productId)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${authToken}` },
        }
      );
      return res.ok;
    } catch {
      return false;
    }
  },

  async addListToCart(
    listId: string,
    authToken?: string | null
  ): Promise<{
    success: boolean;
    added: Array<{ product: Product; qtyMilli: number; quantity: number }>;
    skipped: Array<{ productId: string; name: string; reason: string }>;
    error?: string;
  }> {
    if (!authToken) return { success: false, added: [], skipped: [], error: "Sign in required" };
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/lists/${listId}/to-cart`, {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        return { success: true, added: data.added ?? [], skipped: data.skipped ?? [] };
      }
      return { success: false, added: [], skipped: [], error: data.error || "Failed to add list" };
    } catch (e: any) {
      return { success: false, added: [], skipped: [], error: e.message || "Network error" };
    }
  },

  async registerDeviceToken(
    expoPushToken: string,
    platform: "android" | "ios" | "web",
    authToken: string
  ): Promise<boolean> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/device-token`, {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ expoPushToken, platform }),
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  async unregisterDeviceToken(
    expoPushToken: string | null | undefined,
    authToken: string
  ): Promise<boolean> {
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/device-token`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
        body: JSON.stringify(expoPushToken ? { expoPushToken } : {}),
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  async getProfile(
    authToken?: string | null
  ): Promise<{ id: string; name: string | null; email: string | null; phone: string | null; marketingOptIn: boolean } | null> {
    if (!authToken) return null;
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/profile`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data.user ?? null;
    } catch {
      return null;
    }
  },

  async updateMarketingOptIn(
    marketingOptIn: boolean,
    authToken?: string | null
  ): Promise<boolean> {
    if (!authToken) return false;
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/user/profile`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ marketingOptIn }),
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  /**
   * Validate pincode serviceability
   */
  checkPincode(pincode: string): boolean {
    return SERVICEABLE_PINCODES.includes(pincode);
  },
};
