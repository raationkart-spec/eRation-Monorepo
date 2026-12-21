import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  ScrollView,
  FlatList,
} from "react-native";
import {
  Apple,
  Milk,
  Coffee,
  Sparkles,
  Package,
  Snowflake,
  Wheat,
} from "lucide-react-native";

import { Header } from "../../components/Header";
import { ProductCard, PRODUCT_CARD_HEIGHT } from "../../components/ProductCard";
import { ProductGridSkeleton } from "../../components/Skeleton";
import { PincodeModal } from "../../components/PincodeModal";
import { UnserviceableLocationView } from "../../components/UnserviceableLocationView";
import { Toast } from "../../components/Toast";

import { useLocationStore } from "../../store/useLocationStore";
import { useCatalogStore, getNonEmptyCategories } from "../../store/useCatalogStore";
import { SEMART_COLORS, SPACING, TABULAR_NUMS } from "../../lib/theme";
import type { Product } from "../../lib/types";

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

export default function CategoriesScreen() {
  const { isServiceable } = useLocationStore();

  const [loading, setLoading] = useState(
    () => useCatalogStore.getState().products.length === 0
  );
  const categories = useCatalogStore((s) => s.categories);
  const products = useCatalogStore((s) => s.products);
  const refreshCatalog = useCatalogStore((s) => s.refreshCatalog);
  const [selectedCategorySlug, setSelectedCategorySlug] = useState<string>("");

  const [locationModalVisible, setLocationModalVisible] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    refreshCatalog(false).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [refreshCatalog]);

  const activeCategories = useMemo(
    () => getNonEmptyCategories(categories, products),
    [categories, products]
  );

  useEffect(() => {
    if (
      activeCategories.length > 0 &&
      !activeCategories.some((c) => c.slug === selectedCategorySlug)
    ) {
      setSelectedCategorySlug(activeCategories[0].slug);
    }
  }, [activeCategories, selectedCategorySlug]);

  const selectedCategory = activeCategories.find((c) => c.slug === selectedCategorySlug);
  const filteredProducts = useMemo(
    () =>
      products.filter(
        (p) =>
          (p.categorySlug === selectedCategorySlug ||
            (selectedCategorySlug === "fruits-vegetables" && p.categorySlug === "fruits-veg")) &&
          p.isActive
      ),
    [products, selectedCategorySlug]
  );

  const renderProduct = useCallback(
    ({ item }: { item: Product }) => (
      <View style={styles.gridItem}>
        <ProductCard product={item} />
      </View>
    ),
    []
  );

  const getItemLayout = useCallback(
    (_: ArrayLike<Product> | null | undefined, index: number) => {
      const row = Math.floor(index / 2);
      return {
        length: PRODUCT_CARD_HEIGHT,
        offset: PRODUCT_CARD_HEIGHT * row,
        index,
      };
    },
    []
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header onOpenLocationModal={() => setLocationModalVisible(true)} />

      {!isServiceable ? (
        <UnserviceableLocationView
          onOpenPincodeModal={() => setLocationModalVisible(true)}
        />
      ) : loading && products.length === 0 ? (
        <View style={styles.loadingWrap}>
          <ProductGridSkeleton count={6} />
        </View>
      ) : (
        <View style={styles.mainLayout}>
          {/* Left Category Sidebar */}
          <ScrollView
            style={styles.sidebar}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.sidebarContent}
          >
            {activeCategories.map((cat) => {
              const isSelected = cat.slug === selectedCategorySlug;
              const IconComp = CATEGORY_ICON_MAP[cat.slug] || Apple;
              const iconColor = isSelected ? SEMART_COLORS.orange : SEMART_COLORS.muted;

              return (
                <TouchableOpacity
                  key={cat.id}
                  style={[styles.sidebarItem, isSelected && styles.sidebarItemActive]}
                  onPress={() => setSelectedCategorySlug(cat.slug)}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel={`${cat.name} category`}
                  accessibilityState={{ selected: isSelected }}
                >
                  <IconComp size={20} color={iconColor} />
                  <Text style={[styles.sidebarText, isSelected && styles.sidebarTextActive]}>
                    {cat.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Right Product Grid */}
          <View style={styles.productArea}>
            <View style={styles.categoryHeader}>
              <Text style={styles.categoryTitle}>{selectedCategory?.name}</Text>
              <Text style={styles.itemCountText}>
                {filteredProducts.length} {filteredProducts.length === 1 ? "Item" : "Items"}
              </Text>
            </View>

            <FlatList
              data={filteredProducts}
              keyExtractor={(item) => item.id}
              renderItem={renderProduct}
              numColumns={2}
              getItemLayout={getItemLayout}
              initialNumToRender={8}
              maxToRenderPerBatch={8}
              windowSize={5}
              removeClippedSubviews
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.gridContent}
            />
          </View>
        </View>
      )}

      {/* Pincode & Location Modal */}
      <PincodeModal
        visible={locationModalVisible}
        onClose={() => setLocationModalVisible(false)}
        onToast={(msg) => setToastMessage(msg)}
      />

      <Toast message={toastMessage} onHide={() => setToastMessage(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SEMART_COLORS.white,
  },
  loadingWrap: {
    flex: 1,
    padding: SPACING.md,
  },
  mainLayout: {
    flex: 1,
    flexDirection: "row",
  },
  sidebar: {
    width: 84,
    flexGrow: 0,
    flexShrink: 0,
    backgroundColor: SEMART_COLORS.surface,
    borderRightWidth: 1,
    borderRightColor: SEMART_COLORS.line,
  },
  sidebarContent: {
    paddingVertical: SPACING.xs,
  },
  sidebarItem: {
    minHeight: 62,
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.xs,
    alignItems: "center",
    justifyContent: "center",
    borderBottomWidth: 1,
    borderBottomColor: SEMART_COLORS.borderLight,
    gap: 4,
  },
  sidebarItemActive: {
    backgroundColor: SEMART_COLORS.white,
    borderLeftWidth: 3,
    borderLeftColor: SEMART_COLORS.orange,
  },
  sidebarText: {
    fontSize: 9.5,
    fontWeight: "700",
    color: SEMART_COLORS.muted,
    textAlign: "center",
    lineHeight: 12,
  },
  sidebarTextActive: {
    color: SEMART_COLORS.orange,
    fontWeight: "900",
  },
  productArea: {
    flex: 1,
    backgroundColor: SEMART_COLORS.white,
  },
  categoryHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: SEMART_COLORS.borderLight,
  },
  categoryTitle: {
    fontSize: 14,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  itemCountText: {
    ...TABULAR_NUMS,
    fontSize: 11,
    fontWeight: "700",
    color: SEMART_COLORS.muted,
  },
  gridContent: {
    padding: SPACING.xs,
    paddingBottom: 90,
  },
  gridItem: {
    width: "50%",
  },
});
