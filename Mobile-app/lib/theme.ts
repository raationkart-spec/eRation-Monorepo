import { Platform, type ViewStyle, type TextStyle } from "react-native";

export const SEMART_COLORS = {
  // Brand
  orange: "#f65a0a",
  orangeDark: "#d94e06",
  orangeSoftBg: "#fff8f3",
  orangeSoftBorder: "#fac9ad",

  // Neutrals & Surfaces
  navy: "#101b2d",
  slate700: "#334155",
  muted: "#64748b", // High-contrast muted (>= 4.5:1 on white)
  subtle: "#94a3b8",
  line: "#e9e9e5",
  borderLight: "#f1f5f9",
  surface: "#f8fafc",
  cream: "#fff4e9",
  creamBg: "#FFF7EE",
  imageWell: "#f7f7f2",
  searchBg: "#f4f5f4",
  white: "#ffffff",

  // Semantic
  green: "#15803d",
  greenBg: "#dcfce7",
  greenBorder: "#bbf7d0",
  red: "#dc2626",
  redBg: "#fef2f2",
  redBorder: "#fecaca",
  amber: "#b45309",
  amberBg: "#fef3c7",
  rewardBg: "#fff7dc",
  rewardBorder: "#fde68a",
  rewardText: "#80551c",
  truecallerBlue: "#0784ed",
} as const;

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const RADII = {
  xs: 6,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

export const TYPOGRAPHY: Record<string, TextStyle> = {
  hero: {
    fontSize: 24,
    fontWeight: "900",
    lineHeight: 28,
    letterSpacing: -0.6,
  },
  h1: {
    fontSize: 20,
    fontWeight: "900",
    lineHeight: 26,
    letterSpacing: -0.4,
  },
  h2: {
    fontSize: 17,
    fontWeight: "900",
    lineHeight: 22,
    letterSpacing: -0.3,
  },
  h3: {
    fontSize: 15,
    fontWeight: "800",
    lineHeight: 20,
  },
  body: {
    fontSize: 14,
    fontWeight: "600",
    lineHeight: 20,
  },
  bodyBold: {
    fontSize: 14,
    fontWeight: "800",
    lineHeight: 20,
  },
  caption: {
    fontSize: 12,
    fontWeight: "600",
    lineHeight: 16,
  },
  micro: {
    fontSize: 10,
    fontWeight: "800",
    lineHeight: 14,
  },
};

export const TABULAR_NUMS: TextStyle = {
  fontVariant: ["tabular-nums"],
};

export const SHADOWS: Record<"card" | "floating" | "bar", ViewStyle> = {
  card: Platform.select({
    ios: {
      shadowColor: "#101b2d",
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.05,
      shadowRadius: 6,
    },
    android: {
      elevation: 1,
    },
    default: {},
  }) as ViewStyle,
  floating: Platform.select({
    ios: {
      shadowColor: "#d75726",
      shadowOffset: { width: 0, height: 5 },
      shadowOpacity: 0.25,
      shadowRadius: 12,
    },
    android: {
      elevation: 8,
    },
    default: {},
  }) as ViewStyle,
  bar: Platform.select({
    ios: {
      shadowColor: "#101b2d",
      shadowOffset: { width: 0, height: -2 },
      shadowOpacity: 0.06,
      shadowRadius: 8,
    },
    android: {
      elevation: 6,
    },
    default: {},
  }) as ViewStyle,
};

export const TOUCH_TARGET_MIN = 44;
