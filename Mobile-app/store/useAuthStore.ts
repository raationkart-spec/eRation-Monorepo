import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { User } from "../lib/types";
import {
  deleteSecureAuthToken,
  migrateAndLoadAuthToken,
  setSecureAuthToken,
} from "../lib/secureAuthToken";

interface AuthState {
  user: User | null;
  authToken: string | null;
  authTokenHydrated: boolean;
  tokenBalance: number;
  hydrateAuthToken: () => Promise<void>;
  setTokenBalance: (tokenBalance: number) => void;
  setUser: (user: User | null) => void;
  loginWithBackend: (user: Partial<User>, token?: string | null) => void;
  loginWithPhone: (phone: string, name?: string) => void;
  loginWithGoogle: () => void;
  logout: () => void;
  updateName: (name: string) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      authToken: null,
      authTokenHydrated: false,
      tokenBalance: 0,
      hydrateAuthToken: async () => {
        if (get().authTokenHydrated) return;
        const token = await migrateAndLoadAuthToken();
        set((state) => ({
          authToken: state.authToken || token,
          authTokenHydrated: true,
        }));
      },
      setTokenBalance: (tokenBalance) => set({ tokenBalance }),
      setUser: (user) => set({ user }),
      loginWithBackend: (userData, token) => {
        if (token) {
          void setSecureAuthToken(token);
        }
        set((state) => ({
          user: {
            id: userData.id || state.user?.id || "u_" + Date.now(),
            email: userData.email || state.user?.email || "",
            name: userData.name || state.user?.name || userData.email?.split("@")[0] || "Semart Shopper",
            phone: userData.phone || state.user?.phone || "",
            role: userData.role || state.user?.role || "CUSTOMER",
            image: userData.image || state.user?.image,
          },
          ...(token ? { authToken: token } : {}),
          ...(typeof userData.tokenBalance === "number" ? { tokenBalance: userData.tokenBalance } : {}),
        }));
      },
      loginWithPhone: (phone, name) =>
        set({
          user: {
            id: "u_" + Date.now(),
            name: name || "Semart Shopper",
            phone,
            role: "CUSTOMER",
          },
        }),
      loginWithGoogle: () =>
        set({
          user: {
            id: "u_google_demo",
            name: "Demo Shopper",
            email: "demo.shopper@gmail.com",
            phone: "+91 98000 12345",
            role: "CUSTOMER",
          },
        }),
      logout: () => {
        void deleteSecureAuthToken();
        set({ user: null, authToken: null, tokenBalance: 0 });
      },
      updateName: (name) =>
        set((s) => (s.user ? { user: { ...s.user, name } } : s)),
    }),
    {
      name: "qc-auth-mobile",
      storage: createJSONStorage(() => AsyncStorage),
      // Never persist authToken in AsyncStorage; it lives in expo-secure-store.
      partialize: (state) => ({
        user: state.user,
        tokenBalance: state.tokenBalance,
      }),
    }
  )
);
