import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
  StatusBar,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ArrowLeft,
  Apple,
  Milk,
  Coffee,
  Sparkles,
  Package,
  Snowflake,
  Wheat,
  LayoutGrid,
} from "lucide-react-native";

import { ProductCard } from "../../components/ProductCard";
import { UnserviceableLocationView } from "../../components/UnserviceableLocationView";
import { PincodeModal } from "../../components/PincodeModal";
import { Toast } from "../../components/Toast";
import { useLocationStore } from "../../store/useLocationStore";
import { useCatalogStore } from "../../store/useCatalogStore";

const CATEGORY_ICON_MAP: Record<string, React.ComponentType<{ size: number; color: string }>> = {
  "fruits-vegetables": Apple,
  "dairy-eggs": Milk,
  "bakery-breads": Coffee,
  "snacks-beverages": Sparkles,
  "household-cleaning": Package,
  "personal-care": Sparkles,
  "frozen-foods": Snowflake,
  "staples-grains": Wheat,
};

export default function SingleCategoryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { isServiceable } = useLocationStore();

  const [locationModalVisible, setLocationModalVisible] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const topPadding = Math.max(insets.top, Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12);

  const allCategories = useCatalogStore((s) => s.categories);
  const allProducts = useCatalogStore((s) => s.products);
  const refreshCatalog = useCatalogStore((s) => s.refreshCatalog);
  const [loading, setLoading] = useState(
    () => useCatalogStore.getState().products.length === 0
  );

  useEffect(() => {
    let active = true;
    refreshCatalog(false).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [refreshCatalog, slug]);

  const category = allCategories.find((c) => c.slug === slug) || null;
  const products = allProducts.filter(
    (p) =>
      p.isActive &&
      (p.categorySlug === slug ||
        (slug === "fruits-vegetables" && p.categorySlug === "fruits-veg"))
  );

  const IconComp = (slug && CATEGORY_ICON_MAP[slug]) || LayoutGrid;

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={[styles.header, { paddingTop: topPadding + 6 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <ArrowLeft size={20} color="#0f172a" />
        </TouchableOpacity>
        <View style={styles.headerTitleWrapper}>
          <IconComp size={18} color="#ea580c" />
          <Text style={styles.headerTitle}>{category?.name || "Category"}</Text>
        </View>
      </View>

      {!isServiceable ? (
        <UnserviceableLocationView
          onOpenPincodeModal={() => setLocationModalVisible(true)}
        />
      ) : loading && products.length === 0 ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color="#ea580c" />
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
          <View style={styles.metaRow}>
            <Text style={styles.metaText}>
              Showing {products.length} {products.length === 1 ? "product" : "products"}
            </Text>
          </View>

          <View style={styles.productGrid}>
            {products.map((product) => (
              <View key={product.id} style={styles.gridItem}>
                <ProductCard product={product} />
              </View>
            ))}
          </View>
        </ScrollView>
      )}

      {/* Pincode Modal */}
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
    backgroundColor: "#f8fafc",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#ffffff",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
    gap: 12,
  },
  backBtn: {
    padding: 4,
  },
  headerTitleWrapper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "900",
    color: "#0f172a",
  },
  loadingBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  scrollContent: {
    padding: 12,
    paddingBottom: 40,
  },
  metaRow: {
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  metaText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#94a3b8",
  },
  productGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginHorizontal: -4,
  },
  gridItem: {
    width: "50%",
  },
});
