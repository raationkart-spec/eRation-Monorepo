import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  FlatList,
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

import { ProductCard, PRODUCT_CARD_HEIGHT } from "../../components/ProductCard";
import { ProductGridSkeleton } from "../../components/Skeleton";
import { UnserviceableLocationView } from "../../components/UnserviceableLocationView";
import { PincodeModal } from "../../components/PincodeModal";
import { Toast } from "../../components/Toast";
import { useLocationStore } from "../../store/useLocationStore";
import { useCatalogStore } from "../../store/useCatalogStore";
import { api } from "../../lib/api";
import { SEMART_COLORS, SPACING, TABULAR_NUMS } from "../../lib/theme";
import type { Product } from "../../lib/types";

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

  const topPadding = Math.max(
    insets.top,
    Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12
  );

  const allCategories = useCatalogStore((s) => s.categories);
  const allProducts = useCatalogStore((s) => s.products);
  const refreshCatalog = useCatalogStore((s) => s.refreshCatalog);

  const cachedCategoryProducts = useMemo(
    () =>
      allProducts.filter(
        (p) =>
          p.isActive &&
          (p.categorySlug === slug ||
            (slug === "fruits-vegetables" && p.categorySlug === "fruits-veg"))
      ),
    [allProducts, slug]
  );

  const [pagedProducts, setPagedProducts] = useState<Product[]>(cachedCategoryProducts);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(cachedCategoryProducts.length === 0);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let active = true;
    void refreshCatalog(false);
    if (slug) {
      api
        .getProductsPage({ category: slug, limit: 30 })
        .then((page) => {
          if (!active) return;
          if (page.products.length > 0 || cachedCategoryProducts.length === 0) {
            setPagedProducts(page.products);
            setNextCursor(page.nextCursor);
            setHasMore(page.hasMore);
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else {
      setLoading(false);
    }
    return () => {
      active = false;
    };
  }, [refreshCatalog, slug]);

  const loadMore = useCallback(async () => {
    if (!slug || !hasMore || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await api.getProductsPage({
        category: slug,
        limit: 30,
        cursor: nextCursor,
      });
      setPagedProducts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...page.products.filter((p) => !seen.has(p.id))];
      });
      setNextCursor(page.nextCursor);
      setHasMore(page.hasMore);
    } finally {
      setLoadingMore(false);
    }
  }, [slug, hasMore, nextCursor, loadingMore]);

  const category = allCategories.find((c) => c.slug === slug) || null;
  const products = pagedProducts.length > 0 ? pagedProducts : cachedCategoryProducts;

  const IconComp = (slug && CATEGORY_ICON_MAP[slug]) || LayoutGrid;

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
      <View style={[styles.header, { paddingTop: topPadding + 6 }]}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <ArrowLeft size={20} color={SEMART_COLORS.navy} />
        </TouchableOpacity>
        <View style={styles.headerTitleWrapper}>
          <IconComp size={18} color={SEMART_COLORS.orange} />
          <Text style={styles.headerTitle}>{category?.name || "Category"}</Text>
        </View>
      </View>

      {!isServiceable ? (
        <UnserviceableLocationView
          onOpenPincodeModal={() => setLocationModalVisible(true)}
        />
      ) : loading && products.length === 0 ? (
        <View style={styles.loadingBox}>
          <ProductGridSkeleton count={6} />
        </View>
      ) : products.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyEmoji}>🧺</Text>
          <Text style={styles.emptyTitle}>Is category mein abhi koi item nahi</Text>
          <Text style={styles.emptySub}>Check back soon or browse other categories.</Text>
        </View>
      ) : (
        <FlatList
          data={products}
          keyExtractor={(item) => item.id}
          renderItem={renderProduct}
          numColumns={2}
          getItemLayout={getItemLayout}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={5}
          removeClippedSubviews
          showsVerticalScrollIndicator={false}
          onEndReached={loadMore}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            loadingMore ? (
              <View style={{ paddingVertical: 16, alignItems: "center" }}>
                <ActivityIndicator size="small" color={SEMART_COLORS.orange} />
              </View>
            ) : null
          }
          contentContainerStyle={styles.scrollContent}
          ListHeaderComponent={
            <View style={styles.metaRow}>
              <Text style={styles.metaText}>
                Showing {products.length} {products.length === 1 ? "product" : "products"}
              </Text>
            </View>
          }
        />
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
    backgroundColor: SEMART_COLORS.surface,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SEMART_COLORS.white,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: SEMART_COLORS.line,
    gap: SPACING.sm,
  },
  backBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitleWrapper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  loadingBox: {
    flex: 1,
    padding: SPACING.md,
  },
  emptyBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: SPACING.xxl,
  },
  emptyEmoji: {
    fontSize: 40,
    marginBottom: SPACING.sm,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
    textAlign: "center",
  },
  emptySub: {
    fontSize: 13,
    color: SEMART_COLORS.muted,
    textAlign: "center",
    marginTop: SPACING.xs,
  },
  scrollContent: {
    padding: SPACING.md,
    paddingBottom: 90,
  },
  metaRow: {
    marginBottom: SPACING.sm,
    paddingHorizontal: SPACING.xs,
  },
  metaText: {
    ...TABULAR_NUMS,
    fontSize: 12,
    fontWeight: "700",
    color: SEMART_COLORS.muted,
  },
  gridItem: {
    width: "50%",
  },
});
