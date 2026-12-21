import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Address, Order, OrderStatus } from "../lib/types";
import { api } from "../lib/api";
import { useAuthStore } from "./useAuthStore";

/** Ids minted on the device before the server has accepted the address. */
const isLocalId = (id: string) => id.startsWith("addr_");
const token = () => useAuthStore.getState().authToken;

let addressSync: Promise<void> = Promise.resolve();

async function runAddressSync(): Promise<void> {
  const t = token();
  if (!t) return;
  const store = useShopStore;
  // Push device-only addresses first so they are not lost when the server list replaces ours.
  for (const local of store.getState().addresses.filter((x) => isLocalId(x.id))) {
    const { id, ...fields } = local;
    const created = await api.saveAddress(t, fields, true);
    if (!created) return; // offline or rejected: keep the local copy, retry on next sync
    store.setState((s) => ({ addresses: s.addresses.map((x) => (x.id === id ? created : x)) }));
  }
  const remote = await api.fetchAddresses(t);
  if (remote) store.setState({ addresses: remote });
}

interface ShopState {
  addresses: Address[];
  orders: Order[];
  appliedCoupon: { code: string; discount: number } | null;
  setAppliedCoupon: (coupon: { code: string; discount: number } | null) => void;
  addAddress: (a: Omit<Address, "id">) => Address;
  updateAddress: (a: Address) => void;
  deleteAddress: (id: string) => void;
  setDefaultAddress: (id: string) => void;
  /** Merge device-only addresses into the account and replace local state with the server list. */
  syncAddresses: () => Promise<void>;
  addOrder: (o: Order) => void;
  upsertOrder: (o: Order) => void;
  updateOrderStatus: (id: string, status: OrderStatus, note?: string) => void;
  cancelOrder: (id: string) => void;
}

export const useShopStore = create<ShopState>()(
  persist(
    (set, get) => ({
      addresses: [],
      orders: [],
      appliedCoupon: null,
      setAppliedCoupon: (appliedCoupon) => set({ appliedCoupon }),
      addAddress: (a) => {
        const addr: Address = { ...a, id: "addr_" + Date.now() };
        set((s) => ({
          addresses: addr.isDefault
            ? [...s.addresses.map((x) => ({ ...x, isDefault: false })), addr]
            : [...s.addresses, addr],
        }));
        // Local-first: the UI never waits on the network; failures are retried by syncAddresses().
        void get().syncAddresses();
        return addr;
      },
      updateAddress: (a) => {
        set((s) => ({
          addresses: s.addresses.map((x) => (x.id === a.id ? a : x)),
        }));
        const t = token();
        if (t && !isLocalId(a.id)) void api.saveAddress(t, a, false);
        else void get().syncAddresses();
      },
      deleteAddress: (id) => {
        set((s) => ({ addresses: s.addresses.filter((x) => x.id !== id) }));
        const t = token();
        if (t && !isLocalId(id)) void api.removeAddress(t, id);
      },
      setDefaultAddress: (id) => {
        set((s) => ({
          addresses: s.addresses.map((x) => ({
            ...x,
            isDefault: x.id === id,
          })),
        }));
        const t = token();
        const target = get().addresses.find((x) => x.id === id);
        if (t && target && !isLocalId(id)) void api.saveAddress(t, { id, isDefault: true }, false);
      },
      syncAddresses: () => {
        // Serialise runs so a local address is never POSTed twice by overlapping syncs.
        addressSync = addressSync.then(runAddressSync, runAddressSync);
        return addressSync;
      },
      addOrder: (o) => set((s) => ({ orders: [o, ...s.orders] })),
      upsertOrder: (order) =>
        set((s) => {
          const exists = s.orders.some((o) => o.id === order.id || o.orderNumber === order.orderNumber);
          if (exists) {
            return {
              orders: s.orders.map((o) =>
                o.id === order.id || o.orderNumber === order.orderNumber ? { ...o, ...order } : o
              ),
            };
          }
          return { orders: [order, ...s.orders] };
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
      name: "qc-shop-mobile",
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
