import React from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from "react-native";
import { useRouter } from "expo-router";
import {
  Apple,
  Milk,
  Coffee,
  Sparkles,
  Package,
  Snowflake,
  Wheat,
  LayoutGrid,
} from "lucide-react-native";
import type { Category } from "../lib/types";
import { useSemartTheme } from "../store/useThemeStore";

const CATEGORY_ICON_MAP: Record<string, React.ComponentType<{ size: number; color: string }>> = {
  "fruits-vegetables": Apple,
  "fruits-veg": Apple,
  "dairy-eggs": Milk,
  "dairy": Milk,
  "bakery-breads": Coffee,
  "bakery": Coffee,
  "snacks-beverages": Sparkles,
  "snacks": Sparkles,
  "household-cleaning": Package,
  "household": Package,
  "personal-care": Sparkles,
  "frozen-foods": Snowflake,
  "staples-grains": Wheat,
  "staples": Wheat,
};

const PASTEL_TILES = ["#fff4e9", "#eaf5e9", "#f5f5ef", "#fff1df"];

interface CategoryChipsProps {
  categories: Category[];
  selectedSlug?: string;
  onSelect?: (slug: string) => void;
}

export function CategoryChips({ categories, selectedSlug, onSelect }: CategoryChipsProps) {
  const router = useRouter();
  const { isDark, colors } = useSemartTheme();
  const activeCats = categories
    .filter((c) => c.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  if (activeCats.length === 0) return null;

  return (
    <View style={styles.container}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {activeCats.map((cat, idx) => {
          const isSelected = selectedSlug === cat.slug;
          const IconComp = CATEGORY_ICON_MAP[cat.slug] || LayoutGrid;
          const tileBg = isSelected
            ? colors.orangeSoftBg
            : isDark
            ? colors.surface
            : PASTEL_TILES[idx % PASTEL_TILES.length];
          const iconColor = isSelected ? colors.orange : colors.text;

          return (
            <TouchableOpacity
              key={cat.id}
              style={styles.tileWrapper}
              onPress={() => {
                if (onSelect) {
                  onSelect(cat.slug);
                } else {
                  router.push(`/category/${cat.slug}`);
                }
              }}
              activeOpacity={0.8}
            >
              <View
                style={[
                  styles.iconTile,
                  { backgroundColor: tileBg, borderColor: colors.line },
                  isSelected && styles.iconTileSelected,
                ]}
              >
                <IconComp size={22} color={iconColor} />
              </View>
              <Text
                style={[
                  styles.name,
                  { color: colors.text },
                  isSelected && styles.nameSelected,
                ]}
                numberOfLines={2}
              >
                {cat.name}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: 14,
    marginBottom: 4,
  },
  scrollContent: {
    paddingHorizontal: 14,
    gap: 10,
  },
  tileWrapper: {
    width: 74,
    alignItems: "center",
    gap: 6,
  },
  iconTile: {
    width: 64,
    height: 64,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#e9e9e5",
  },
  iconTileSelected: {
    borderColor: "#f65a0a",
    borderWidth: 1.5,
  },
  name: {
    fontSize: 11,
    fontWeight: "700",
    color: "#101b2d",
    textAlign: "center",
    lineHeight: 14,
  },
  nameSelected: {
    color: "#f65a0a",
    fontWeight: "900",
  },
});
