import React, { useState, useEffect, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  SafeAreaView,
  TouchableOpacity,
  RefreshControl,
  FlatList,
} from "react-native";
import { useRouter } from "expo-router";
import {
  ChevronRight,
  Apple,
  Milk,
  Coffee,
  Sparkles,
  Package,
  Snowflake,
  Wheat,
  RotateCw,
} from "lucide-react-native";

import { Header } from "../../components/Header";
import { PincodeModal } from "../../components/PincodeModal";
import { BannerCarousel } from "../../components/BannerCarousel";
import { CategoryChips } from "../../components/CategoryChips";
import { BuyItAgain } from "../../components/BuyItAgain";
import { FlashDeals } from "../../components/FlashDeals";
import { ChefsChoiceBundle } from "../../components/ChefsChoiceBundle";
import { ProductCard } from "../../components/ProductCard";
import { HomeSkeleton } from "../../components/Skeleton";
import { UnserviceableLocationView } from "../../components/UnserviceableLocationView";
import { Toast } from "../../components/Toast";
import { useCatalogStore } from "../../store/useCatalogStore";
import { useLocationStore } from "../../store/useLocationStore";
import { SEMART_COLORS, SPACING, RADII } from "../../lib/theme";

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

export default function HomeScreen() {
  const router = useRouter();
  const { isServiceable, initLocationOnAppLaunch } = useLocationStore();

  const [locationModalVisible, setLocationModalVisible] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [loading, setLoading] = useState(
    () => useCatalogStore.getState().products.length === 0
  );
  const [refreshing, setRefreshing] = useState(false);

  const categories = useCatalogStore((s) => s.categories);
  const banners = useCatalogStore((s) => s.banners);
  const products = useCatalogStore((s) => s.products);
  const flashDeals = useCatalogStore((s) => s.flashDeals);
  const bundles = useCatalogStore((s) => s.bundles);
  const refreshCatalog = useCatalogStore((s) => s.refreshCatalog);

  const loadData = async (force = false) => {
    try {
      await refreshCatalog(force);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    initLocationOnAppLaunch();
    loadData(false);
  }, []);

  const onRefresh = () => {
    setRefreshing(true);
    loadData(true);
  };

  const activeCategories = useMemo(
    () =>
      categories
        .filter((c) => c.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [categories]
  );

  const featuredProducts = useMemo(
    () => products.filter((p) => p.isActive && p.isFeatured),
    [products]
  );

  const categorySections = useMemo(
    () =>
      activeCategories
        .map((cat) => ({
          category: cat,
          products: products.filter(
            (p) =>
              (p.categorySlug === cat.slug ||
                (cat.slug === "fruits-vegetables" && p.categorySlug === "fruits-veg")) &&
              p.isActive
          ),
        }))
        .filter((s) => s.products.length > 0),
    [activeCategories, products]
  );

  const nonEmptyCategories = useMemo(
    () => categorySections.map((s) => s.category),
    [categorySections]
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header onOpenLocationModal={() => setLocationModalVisible(true)} />

      {!isServiceable ? (
        <UnserviceableLocationView
          onOpenPincodeModal={() => setLocationModalVisible(true)}
        />
      ) : loading && products.length === 0 ? (
        <ScrollView showsVerticalScrollIndicator={false}>
          <HomeSkeleton />
        </ScrollView>
      ) : products.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyEmoji}>🛒</Text>
          <Text style={styles.emptyTitle}>Store load nahi ho paya</Text>
          <Text style={styles.emptySub}>
            Check your internet connection and tap retry to load fresh groceries.
          </Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => {
              setLoading(true);
              loadData(true);
            }}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Retry loading store"
          >
            <RotateCw size={15} color={SEMART_COLORS.white} />
            <Text style={styles.retryBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={[SEMART_COLORS.orange]}
            />
          }
        >
          {/* Semart Cream Hero Card */}
          <View style={styles.heroCard}>
            <View style={styles.heroLeft}>
              <Text style={styles.heroEyebrow}>FRESH FINDS • EVERY DAY</Text>
              <Text style={styles.heroTitle}>
                Groceries in{"\n"}
                <Text style={styles.heroAccent}>minutes.</Text>
              </Text>
              <Text style={styles.heroSub}>Fresh essentials, delivered in Siliguri.</Text>
            </View>
            <View style={styles.heroArtCircle}>
              <Text style={styles.heroEmoji}>🛍️</Text>
            </View>
          </View>

          {/* Promotional Banners (when configured in admin) */}
          {banners.length > 0 ? <BannerCarousel banners={banners} /> : null}

          {/* Shop by category (only non-empty categories) */}
          {nonEmptyCategories.length > 0 ? (
            <View style={styles.catHeader}>
              <Text style={styles.sectionTitle}>Shop by category</Text>
              <TouchableOpacity
                style={styles.seeAllBtn}
                onPress={() => router.push("/(tabs)/categories")}
                activeOpacity={0.7}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="button"
                accessibilityLabel="See all categories"
              >
                <Text style={styles.seeAllText}>See all</Text>
                <ChevronRight size={14} color={SEMART_COLORS.orange} />
              </TouchableOpacity>
            </View>
          ) : null}
          <CategoryChips categories={nonEmptyCategories} />

          {/* Buy It Again */}
          <BuyItAgain products={products} />

          {/* Featured Rail */}
          {featuredProducts.length > 0 ? (
            <View style={styles.featuredSection}>
              <View style={styles.featuredHeader}>
                <View style={styles.sectionTitleWrapper}>
                  <Sparkles size={17} color={SEMART_COLORS.orange} />
                  <Text style={styles.sectionTitle}>Semart Specials</Text>
                </View>
              </View>
              <FlatList
                horizontal
                data={featuredProducts.slice(0, 10)}
                keyExtractor={(item) => item.id}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.featuredRail}
                renderItem={({ item }) => (
                  <View style={styles.featuredCardWrap}>
                    <ProductCard product={item} />
                  </View>
                )}
              />
            </View>
          ) : null}

          {/* Flash Deals */}
          {flashDeals.length > 0 ? <FlashDeals deals={flashDeals} /> : null}

          {/* Chef's Choice Bundles */}
          <ChefsChoiceBundle bundles={bundles} />

          {/* Category Sections */}
          {categorySections.map((section) => {
            const IconComp = CATEGORY_ICON_MAP[section.category.slug] || Apple;
            return (
              <View key={section.category.id} style={styles.sectionContainer}>
                <View style={styles.sectionHeader}>
                  <View style={styles.sectionTitleWrapper}>
                    <IconComp size={18} color={SEMART_COLORS.orange} />
                    <Text style={styles.sectionTitle}>{section.category.name}</Text>
                  </View>

                  <TouchableOpacity
                    style={styles.seeAllBtn}
                    onPress={() => router.push(`/category/${section.category.slug}`)}
                    activeOpacity={0.7}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityRole="button"
                    accessibilityLabel={`See all in ${section.category.name}`}
                  >
                    <Text style={styles.seeAllText}>See all</Text>
                    <ChevronRight size={14} color={SEMART_COLORS.orange} />
                  </TouchableOpacity>
                </View>

                <View style={styles.productGrid}>
                  {section.products.slice(0, 6).map((product) => (
                    <View key={product.id} style={styles.gridItem}>
                      <ProductCard product={product} />
                    </View>
                  ))}
                </View>
              </View>
            );
          })}
        </ScrollView>
      )}

      {/* Pincode & Location Modal */}
      <PincodeModal
        visible={locationModalVisible}
        onClose={() => setLocationModalVisible(false)}
        onToast={(msg) => setToastMessage(msg)}
      />

      {/* Toast Host */}
      <Toast message={toastMessage} onHide={() => setToastMessage(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SEMART_COLORS.white,
  },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: SPACING.xxl,
  },
  emptyEmoji: {
    fontSize: 44,
    marginBottom: SPACING.sm,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  emptySub: {
    fontSize: 13,
    color: SEMART_COLORS.muted,
    textAlign: "center",
    marginTop: SPACING.xs,
    marginBottom: SPACING.lg,
  },
  retryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: SEMART_COLORS.orange,
    paddingHorizontal: SPACING.xl,
    minHeight: 44,
    borderRadius: RADII.md,
  },
  retryBtnText: {
    color: SEMART_COLORS.white,
    fontSize: 14,
    fontWeight: "900",
  },
  scrollContent: {
    paddingBottom: 92,
    paddingTop: SPACING.md,
  },
  heroCard: {
    marginHorizontal: 14,
    backgroundColor: SEMART_COLORS.cream,
    borderRadius: RADII.xl,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
    paddingHorizontal: 18,
    paddingVertical: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  heroLeft: {
    flex: 1,
    paddingRight: 10,
  },
  heroEyebrow: {
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 0.9,
    color: SEMART_COLORS.orange,
    marginBottom: 4,
  },
  heroTitle: {
    fontSize: 24,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
    lineHeight: 28,
    letterSpacing: -0.6,
  },
  heroAccent: {
    color: SEMART_COLORS.orange,
  },
  heroSub: {
    fontSize: 12,
    fontWeight: "600",
    color: SEMART_COLORS.muted,
    marginTop: 6,
  },
  heroArtCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: SEMART_COLORS.white,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  heroEmoji: {
    fontSize: 32,
  },
  catHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: SPACING.lg,
    marginTop: SPACING.lg,
  },
  featuredSection: {
    marginTop: SPACING.lg,
  },
  featuredHeader: {
    paddingHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
  },
  featuredRail: {
    paddingHorizontal: SPACING.md,
  },
  featuredCardWrap: {
    width: 164,
  },
  sectionContainer: {
    marginTop: SPACING.xl,
    paddingHorizontal: SPACING.md,
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: SPACING.xs,
    marginBottom: SPACING.sm,
  },
  sectionTitleWrapper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
    letterSpacing: -0.3,
  },
  seeAllBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    minHeight: 32,
    paddingHorizontal: 4,
  },
  seeAllText: {
    fontSize: 12.5,
    fontWeight: "800",
    color: SEMART_COLORS.orange,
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
