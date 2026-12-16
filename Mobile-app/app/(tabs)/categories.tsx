import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
} from "react-native";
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

import { Header } from "../../components/Header";
import { ProductCard } from "../../components/ProductCard";
import { PincodeModal } from "../../components/PincodeModal";
import { UnserviceableLocationView } from "../../components/UnserviceableLocationView";
import { Toast } from "../../components/Toast";

import { useLocationStore } from "../../store/useLocationStore";
import { useCatalogStore, getNonEmptyCategories } from "../../store/useCatalogStore";
import { useSemartTheme } from "../../store/useThemeStore";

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
  const router = useRouter();
  const { colors } = useSemartTheme();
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

  const activeCategories = React.useMemo(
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
  const filteredProducts = products.filter(
    (p) => (p.categorySlug === selectedCategorySlug || (selectedCategorySlug === "fruits-vegetables" && p.categorySlug === "fruits-veg")) && p.isActive
  );

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.bg }]}>
      <Header onOpenLocationModal={() => setLocationModalVisible(true)} />

      {!isServiceable ? (
        <UnserviceableLocationView
          onOpenPincodeModal={() => setLocationModalVisible(true)}
        />
      ) : loading && products.length === 0 ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#ea580c" />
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
              const iconColor = isSelected ? "#ea580c" : "#64748b";

              return (
                <TouchableOpacity
                  key={cat.id}
                  style={[styles.sidebarItem, isSelected && styles.sidebarItemActive]}
                  onPress={() => setSelectedCategorySlug(cat.slug)}
                  activeOpacity={0.8}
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

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.gridContent}
            >
              <View style={styles.productGrid}>
                {filteredProducts.map((product) => (
                  <View key={product.id} style={styles.gridItem}>
                    <ProductCard product={product} />
                  </View>
                ))}
              </View>
            </ScrollView>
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
    backgroundColor: "#ffffff",
  },
  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  mainLayout: {
    flex: 1,
    flexDirection: "row",
  },
  sidebar: {
    width: 84,
    flexGrow: 0,
    flexShrink: 0,
    backgroundColor: "#f8fafc",
    borderRightWidth: 1,
    borderRightColor: "#e2e8f0",
  },
  sidebarContent: {
    paddingVertical: 4,
  },
  sidebarItem: {
    paddingVertical: 12,
    paddingHorizontal: 4,
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
    gap: 4,
  },
  sidebarItemActive: {
    backgroundColor: "#ffffff",
    borderLeftWidth: 3,
    borderLeftColor: "#ea580c",
  },
  sidebarText: {
    fontSize: 9,
    fontWeight: "700",
    color: "#64748b",
    textAlign: "center",
    lineHeight: 12,
  },
  sidebarTextActive: {
    color: "#ea580c",
    fontWeight: "900",
  },
  productArea: {
    flex: 1,
    backgroundColor: "#ffffff",
  },
  categoryHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },
  categoryTitle: {
    fontSize: 14,
    fontWeight: "900",
    color: "#0f172a",
  },
  itemCountText: {
    fontSize: 10,
    fontWeight: "700",
    color: "#94a3b8",
  },
  gridContent: {
    padding: 4,
    paddingBottom: 24,
  },
  productGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  gridItem: {
    width: "50%",
    padding: 2,
  },
});
