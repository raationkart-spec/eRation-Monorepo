import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  Platform,
  StatusBar,
} from "react-native";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowLeft, ShieldCheck, Truck } from "lucide-react-native";

import { AddToCartButton } from "../../components/AddToCartButton";
import { ProductCard } from "../../components/ProductCard";
import { SkeletonBox } from "../../components/Skeleton";
import { useCatalogStore } from "../../store/useCatalogStore";
import { useCartStore } from "../../store/useCartStore";
import {
  discountPercent,
  formatCartQty,
  formatMoney,
  formatProductUnit,
  formatStepLabel,
  getProductAvailableStock,
  getProductMaxCartQty,
  getProductStep,
  isProductLowStock,
  isProductOutOfStock,
} from "../../lib/format";
import { SEMART_COLORS, SPACING, RADII, SHADOWS, TABULAR_NUMS } from "../../lib/theme";

export default function ProductDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { slug } = useLocalSearchParams<{ slug: string }>();

  const topPadding = Math.max(
    insets.top,
    Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12
  );

  const allProducts = useCatalogStore((s) => s.products);
  const refreshCatalog = useCatalogStore((s) => s.refreshCatalog);
  const setQty = useCartStore((s) => s.setQty);
  const currentQty = useCartStore(
    (s) => s.items.find((i) => i.product?.slug === slug || i.productId === slug)?.quantity ?? 0
  );

  const [loading, setLoading] = useState(
    () => useCatalogStore.getState().products.length === 0
  );
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setSelectedImageIndex(0);
    setImgFailed(false);
    let active = true;
    refreshCatalog(false).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [refreshCatalog, slug]);

  const product = allProducts.find((p) => p.slug === slug) || null;
  const relatedProducts = product
    ? allProducts.filter(
        (p) => p.categorySlug === product.categorySlug && p.id !== product.id && p.isActive
      )
    : [];

  if (loading && !product) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={[styles.header, { paddingTop: topPadding + 6 }]}>
          <TouchableOpacity
            style={styles.headerBackBtn}
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <ArrowLeft size={20} color={SEMART_COLORS.navy} />
          </TouchableOpacity>
          <SkeletonBox width={180} height={18} />
        </View>
        <View style={styles.skeletonBody}>
          <SkeletonBox height={230} borderRadius={RADII.xl} />
          <SkeletonBox height={140} borderRadius={RADII.lg} />
          <SkeletonBox height={90} borderRadius={RADII.lg} />
        </View>
      </SafeAreaView>
    );
  }

  if (!product) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.notFoundBox}>
          <Text style={styles.notFoundEmoji}>🔍</Text>
          <Text style={styles.notFoundText}>Product nahi mila</Text>
          <Text style={styles.notFoundSub}>
            This item may be out of stock or removed from the catalog.
          </Text>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <Text style={styles.backBtnText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const discount = discountPercent(product.mrp, product.price);
  const savings = Math.max(0, product.mrp - product.price);
  const outOfStock = isProductOutOfStock(product);
  const lowStock = isProductLowStock(product);
  const available = getProductAvailableStock(product);
  const maxCartQty = getProductMaxCartQty(product);
  const step = getProductStep(product);

  const looseQuickPicks = product.isLoose
    ? [step, step * 2, step * 4, step * 8]
        .map((q) => Math.round(q * 1000) / 1000)
        .filter((q, idx, arr) => q <= maxCartQty && arr.indexOf(q) === idx)
        .slice(0, 4)
    : [];

  const galleryImages =
    Array.isArray(product.imageUrls) && product.imageUrls.length > 0
      ? product.imageUrls
      : product.imageUrl
        ? [product.imageUrl]
        : [];
  const activeImageUri = galleryImages[selectedImageIndex] || product.imageUrl;

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Top Header */}
      <View style={[styles.header, { paddingTop: topPadding + 6 }]}>
        <TouchableOpacity
          style={styles.headerBackBtn}
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <ArrowLeft size={20} color={SEMART_COLORS.navy} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {product.name}
        </Text>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Product Image Section */}
        <View style={styles.imageContainer}>
          {discount > 0 ? (
            <View style={styles.discountBadge}>
              <Text style={styles.discountText}>{discount}% OFF</Text>
            </View>
          ) : null}

          {galleryImages.length > 1 ? (
            <View style={styles.pageBadge}>
              <Text style={styles.pageBadgeText}>
                {selectedImageIndex + 1} / {galleryImages.length}
              </Text>
            </View>
          ) : null}

          {activeImageUri && !imgFailed ? (
            <Image
              source={{ uri: activeImageUri }}
              style={[styles.mainImage, outOfStock && { opacity: 0.45 }]}
              contentFit="contain"
              transition={200}
              cachePolicy="memory-disk"
              onError={() => setImgFailed(true)}
            />
          ) : (
            <Text style={styles.emojiHero}>{product.emoji || "📦"}</Text>
          )}

          {outOfStock ? (
            <View style={styles.outOfStockBanner}>
              <Text style={styles.outOfStockBannerText}>Currently Out of Stock</Text>
            </View>
          ) : null}
        </View>

        {/* Thumbnail Selector Strip */}
        {galleryImages.length > 1 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.thumbStrip}
          >
            {galleryImages.map((uri, idx) => (
              <TouchableOpacity
                key={`${uri}-${idx}`}
                onPress={() => {
                  setImgFailed(false);
                  setSelectedImageIndex(idx);
                }}
                style={[
                  styles.thumbItem,
                  selectedImageIndex === idx && styles.thumbItemActive,
                ]}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={`Show product image ${idx + 1}`}
              >
                <Image
                  source={{ uri }}
                  style={styles.thumbImage}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                />
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {/* Product Info Section */}
        <View style={styles.infoCard}>
          <Text style={styles.productTitle}>{product.name}</Text>
          <View style={styles.unitRow}>
            <Text style={styles.unitText}>{formatProductUnit(product)}</Text>
            {lowStock ? (
              <View style={styles.lowStockBadge}>
                <Text style={styles.lowStockText}>
                  Only {product.isLoose ? available : Math.floor(available)} left
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.priceRow}>
            <View style={styles.priceContainer}>
              <Text style={styles.priceText}>{formatMoney(product.price)}</Text>
              {discount > 0 ? (
                <Text style={styles.mrpText}>{formatMoney(product.mrp)}</Text>
              ) : null}
            </View>

            {savings > 0 ? (
              <View style={styles.savingsBadge}>
                <Text style={styles.savingsText}>You Save {formatMoney(savings)}</Text>
              </View>
            ) : null}
          </View>

          {product.isLoose && !outOfStock ? (
            <View style={styles.looseSection}>
              <Text style={styles.looseHint}>
                Sold loose in steps of {formatStepLabel(product)}
              </Text>
              {looseQuickPicks.length > 0 ? (
                <View style={styles.quickPickRow}>
                  {looseQuickPicks.map((qty) => {
                    const isSelected = Math.abs(currentQty - qty) < 1e-4;
                    return (
                      <TouchableOpacity
                        key={qty}
                        style={[
                          styles.quickPickChip,
                          isSelected && styles.quickPickChipActive,
                        ]}
                        onPress={() => setQty(product.id, qty, product)}
                        activeOpacity={0.8}
                        accessibilityRole="button"
                        accessibilityLabel={`Select ${formatCartQty(qty, product)}`}
                      >
                        <Text
                          style={[
                            styles.quickPickText,
                            isSelected && styles.quickPickTextActive,
                          ]}
                        >
                          {formatCartQty(qty, product)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ) : null}
            </View>
          ) : null}

          {/* Add to Cart Bar */}
          <View style={styles.addBar}>
            <Text style={styles.addBarLabel}>
              {outOfStock ? "Availability" : "Select Quantity"}
            </Text>
            <View style={styles.stepperWrapper}>
              <AddToCartButton product={product} size="lg" />
            </View>
          </View>
        </View>

        {/* Trust Badges */}
        <View style={styles.trustCard}>
          <View style={styles.trustItem}>
            <Truck size={18} color={SEMART_COLORS.orange} />
            <Text style={styles.trustText}>10-Min Delivery</Text>
          </View>
          <View style={styles.trustDivider} />
          <View style={styles.trustItem}>
            <ShieldCheck size={18} color={SEMART_COLORS.green} />
            <Text style={styles.trustText}>100% Fresh & Quality</Text>
          </View>
        </View>

        {/* Description Section */}
        <View style={styles.infoCard}>
          <Text style={styles.sectionHeader}>Product Details</Text>
          <Text style={styles.descriptionText}>
            {product.description ||
              `Fresh, high-quality ${product.name} delivered directly to your doorstep in Siliguri from Semart.`}
          </Text>
        </View>

        {/* Related Products Section */}
        {relatedProducts.length > 0 ? (
          <View style={styles.relatedSection}>
            <Text style={styles.sectionHeader}>You Might Also Like</Text>
            <View style={styles.relatedGrid}>
              {relatedProducts.slice(0, 4).map((rel) => (
                <View key={rel.id} style={styles.gridItem}>
                  <ProductCard product={rel} />
                </View>
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SEMART_COLORS.surface,
  },
  skeletonBody: {
    padding: SPACING.md,
    gap: SPACING.md,
  },
  notFoundBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: SPACING.xxl,
  },
  notFoundEmoji: {
    fontSize: 44,
    marginBottom: SPACING.sm,
  },
  notFoundText: {
    fontSize: 18,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  notFoundSub: {
    fontSize: 13,
    color: SEMART_COLORS.muted,
    textAlign: "center",
    marginTop: SPACING.xs,
  },
  backBtn: {
    marginTop: SPACING.lg,
    backgroundColor: SEMART_COLORS.orange,
    paddingHorizontal: SPACING.xl,
    minHeight: 44,
    justifyContent: "center",
    borderRadius: RADII.md,
  },
  backBtnText: {
    color: SEMART_COLORS.white,
    fontSize: 13,
    fontWeight: "900",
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
  headerBackBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: RADII.pill,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
    flex: 1,
  },
  scrollContent: {
    padding: SPACING.md,
    paddingBottom: 90,
  },
  imageContainer: {
    height: 230,
    backgroundColor: SEMART_COLORS.white,
    borderRadius: RADII.xl,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    marginBottom: SPACING.md,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    overflow: "hidden",
    ...SHADOWS.card,
  },
  discountBadge: {
    position: "absolute",
    top: 12,
    left: 12,
    backgroundColor: SEMART_COLORS.greenBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.greenBorder,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADII.sm,
    zIndex: 2,
  },
  discountText: {
    color: SEMART_COLORS.green,
    fontSize: 11,
    fontWeight: "900",
  },
  mainImage: {
    width: "80%",
    height: "80%",
  },
  emojiHero: {
    fontSize: 78,
  },
  outOfStockBanner: {
    position: "absolute",
    bottom: 12,
    backgroundColor: "rgba(16, 27, 45, 0.82)",
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: RADII.pill,
  },
  outOfStockBannerText: {
    color: SEMART_COLORS.white,
    fontSize: 12,
    fontWeight: "800",
  },
  infoCard: {
    backgroundColor: SEMART_COLORS.white,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    padding: SPACING.lg,
    marginBottom: SPACING.md,
    ...SHADOWS.card,
  },
  productTitle: {
    fontSize: 19,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
    lineHeight: 24,
  },
  unitRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    marginTop: 4,
  },
  unitText: {
    fontSize: 13,
    fontWeight: "700",
    color: SEMART_COLORS.muted,
  },
  lowStockBadge: {
    backgroundColor: SEMART_COLORS.amberBg,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: RADII.xs,
  },
  lowStockText: {
    fontSize: 11,
    fontWeight: "800",
    color: SEMART_COLORS.amber,
  },
  priceRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: SPACING.md,
  },
  priceContainer: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 8,
  },
  priceText: {
    ...TABULAR_NUMS,
    fontSize: 24,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  mrpText: {
    ...TABULAR_NUMS,
    fontSize: 14,
    fontWeight: "700",
    color: SEMART_COLORS.muted,
    textDecorationLine: "line-through",
  },
  savingsBadge: {
    backgroundColor: SEMART_COLORS.greenBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.greenBorder,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.sm,
  },
  savingsText: {
    ...TABULAR_NUMS,
    color: SEMART_COLORS.green,
    fontSize: 11.5,
    fontWeight: "900",
  },
  looseSection: {
    marginTop: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: SEMART_COLORS.borderLight,
  },
  looseHint: {
    fontSize: 12,
    fontWeight: "700",
    color: SEMART_COLORS.slate700,
    marginBottom: SPACING.sm,
  },
  quickPickRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
  },
  quickPickChip: {
    minHeight: 40,
    paddingHorizontal: 14,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    backgroundColor: SEMART_COLORS.surface,
  },
  quickPickChipActive: {
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    borderColor: SEMART_COLORS.orange,
  },
  quickPickText: {
    ...TABULAR_NUMS,
    fontSize: 12.5,
    fontWeight: "800",
    color: SEMART_COLORS.navy,
  },
  quickPickTextActive: {
    color: SEMART_COLORS.orange,
  },
  addBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: SPACING.lg,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: SEMART_COLORS.borderLight,
  },
  addBarLabel: {
    fontSize: 13.5,
    fontWeight: "800",
    color: SEMART_COLORS.slate700,
  },
  stepperWrapper: {
    minWidth: 136,
  },
  trustCard: {
    backgroundColor: SEMART_COLORS.cream,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
    padding: SPACING.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    marginBottom: SPACING.md,
  },
  trustItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  trustText: {
    fontSize: 11.5,
    fontWeight: "800",
    color: SEMART_COLORS.orangeDark,
  },
  trustDivider: {
    width: 1,
    height: 16,
    backgroundColor: SEMART_COLORS.orangeSoftBorder,
  },
  sectionHeader: {
    fontSize: 15,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
    marginBottom: SPACING.sm,
  },
  descriptionText: {
    fontSize: 13.5,
    color: SEMART_COLORS.slate700,
    lineHeight: 20,
  },
  relatedSection: {
    marginTop: SPACING.sm,
  },
  relatedGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginHorizontal: -4,
  },
  gridItem: {
    width: "50%",
  },
  pageBadge: {
    position: "absolute",
    top: 12,
    right: 12,
    backgroundColor: "rgba(16, 27, 45, 0.65)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADII.sm,
    zIndex: 10,
  },
  pageBadgeText: {
    ...TABULAR_NUMS,
    color: SEMART_COLORS.white,
    fontSize: 10,
    fontWeight: "800",
  },
  thumbStrip: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: SPACING.xs,
    paddingBottom: SPACING.md,
  },
  thumbItem: {
    width: 52,
    height: 52,
    borderRadius: RADII.md,
    borderWidth: 1.5,
    borderColor: SEMART_COLORS.line,
    backgroundColor: SEMART_COLORS.white,
    overflow: "hidden",
    padding: 2,
  },
  thumbItemActive: {
    borderColor: SEMART_COLORS.orange,
    backgroundColor: SEMART_COLORS.orangeSoftBg,
  },
  thumbImage: {
    width: "100%",
    height: "100%",
  },
});
