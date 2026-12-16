import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { SEMART_DARK, SEMART_LIGHT, type SemartPalette } from "../lib/theme";

export type ThemeMode = "light" | "dark";

interface ThemeState {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  toggleTheme: () => void;
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      mode: "light",
      setMode: (mode) => set({ mode }),
      toggleTheme: () => set({ mode: get().mode === "dark" ? "light" : "dark" }),
    }),
    {
      name: "semart-theme",
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);

export function useSemartTheme(): {
  isDark: boolean;
  mode: ThemeMode;
  colors: SemartPalette;
  setMode: (mode: ThemeMode) => void;
  toggleTheme: () => void;
} {
  const mode = useThemeStore((s) => s.mode);
  const setMode = useThemeStore((s) => s.setMode);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);
  const isDark = mode === "dark";
  return {
    isDark,
    mode,
    colors: isDark ? SEMART_DARK : SEMART_LIGHT,
    setMode,
    toggleTheme,
  };
}
