import React, { useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import type { Product } from "../lib/types";
import {
  discountPercent,
  formatMoney,
  formatProductUnit,
  getProductAvailableStock,
  isProductLowStock,
  isProductOutOfStock,
} from "../lib/format";
import { SEMART_COLORS, RADII, SHADOWS, TABULAR_NUMS } from "../lib/theme";
import { AddToCartButton } from "./AddToCartButton";

export const PRODUCT_CARD_HEIGHT = 236;

interface ProductCardProps {
  product: Product;
}

function ProductCardInner({ product }: ProductCardProps) {
  const router = useRouter();
  const [imgFailed, setImgFailed] = useState(false);

  const discount = discountPercent(product.mrp, product.price);
  const outOfStock = isProductOutOfStock(product);
  const lowStock = isProductLowStock(product);
  const available = getProductAvailableStock(product);
  const imageUri = product.imageUrl || product.imageUrls?.[0] || null;

  const openDetail = () => router.push(`/product/${product.slug}`);

  return (
    <View style={[styles.card, outOfStock && styles.cardOutOfStock]}>
      <TouchableOpacity
        style={styles.imageContainer}
        onPress={openDetail}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel={`View ${product.name}`}
      >
        {discount > 0 ? (
          <View style={styles.discountBadge}>
            <Text style={styles.discountText}>{discount}% OFF</Text>
          </View>
        ) : null}

        {imageUri && !imgFailed ? (
          <Image
            source={{ uri: imageUri }}
            style={[styles.productImage, outOfStock && styles.imageDimmed]}
            contentFit="contain"
            transition={150}
            cachePolicy="memory-disk"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <Text style={styles.emojiFallback}>{product.emoji || "📦"}</Text>
        )}

        {outOfStock ? (
          <View style={styles.outOfStockPill}>
            <Text style={styles.outOfStockPillText}>Out of stock</Text>
          </View>
        ) : null}
      </TouchableOpacity>

      <TouchableOpacity
        onPress={openDetail}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel={product.name}
      >
        <Text style={styles.productTitle} numberOfLines={2}>
          {product.name}
        </Text>
      </TouchableOpacity>

      <Text
        style={[styles.unitText, lowStock && styles.lowStockText]}
        numberOfLines={1}
      >
        {formatProductUnit(product)}
        {lowStock
          ? ` · Only ${product.isLoose ? `${available} left` : `${Math.floor(available)} left`}`
          : ""}
      </Text>

      <View style={styles.footerRow}>
        <View style={styles.priceContainer}>
          <Text style={styles.priceText}>{formatMoney(product.price)}</Text>
          {discount > 0 ? (
            <Text style={styles.mrpText}>{formatMoney(product.mrp)}</Text>
          ) : null}
        </View>

        <View style={styles.buttonWrapper}>
          <AddToCartButton product={product} size="sm" />
        </View>
      </View>
    </View>
  );
}

export const ProductCard = React.memo(ProductCardInner);

const styles = StyleSheet.create({
  card: {
    backgroundColor: SEMART_COLORS.white,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    borderRadius: RADII.lg + 1,
    padding: 10,
    margin: 4,
    flex: 1,
    ...SHADOWS.card,
  },
  cardOutOfStock: {
    opacity: 0.78,
  },
  imageContainer: {
    height: 104,
    backgroundColor: SEMART_COLORS.imageWell,
    borderRadius: RADII.md,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    position: "relative",
    marginBottom: 8,
  },
  discountBadge: {
    position: "absolute",
    top: 6,
    left: 6,
    backgroundColor: SEMART_COLORS.greenBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.greenBorder,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADII.xs,
    zIndex: 2,
  },
  discountText: {
    color: SEMART_COLORS.green,
    fontSize: 9,
    fontWeight: "900",
  },
  productImage: {
    width: "85%",
    height: "85%",
  },
  imageDimmed: {
    opacity: 0.5,
  },
  emojiFallback: {
    fontSize: 42,
  },
  outOfStockPill: {
    position: "absolute",
    bottom: 6,
    backgroundColor: "rgba(16, 27, 45, 0.78)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADII.pill,
  },
  outOfStockPillText: {
    color: SEMART_COLORS.white,
    fontSize: 9.5,
    fontWeight: "800",
  },
  productTitle: {
    fontSize: 12.5,
    fontWeight: "700",
    color: SEMART_COLORS.navy,
    minHeight: 34,
    lineHeight: 17,
  },
  unitText: {
    fontSize: 11,
    fontWeight: "600",
    color: SEMART_COLORS.muted,
    marginTop: 2,
  },
  lowStockText: {
    color: SEMART_COLORS.amber,
    fontWeight: "800",
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 8,
    gap: 4,
  },
  priceContainer: {
    flex: 1,
  },
  priceText: {
    ...TABULAR_NUMS,
    fontSize: 15,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  mrpText: {
    ...TABULAR_NUMS,
    fontSize: 10,
    fontWeight: "600",
    color: SEMART_COLORS.muted,
    textDecorationLine: "line-through",
  },
  buttonWrapper: {
    minWidth: 72,
  },
});
