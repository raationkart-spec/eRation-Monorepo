import React from "react";
import { View, Text, TouchableOpacity, StyleSheet, Image } from "react-native";
import { useRouter } from "expo-router";
import type { Product } from "../lib/types";
import { discountPercent, formatMoney } from "../lib/format";
import { SEMART_COLORS } from "../lib/theme";
import { useSemartTheme } from "../store/useThemeStore";
import { AddToCartButton } from "./AddToCartButton";

interface ProductCardProps {
  product: Product;
}

export function ProductCard({ product }: ProductCardProps) {
  const router = useRouter();
  const { colors } = useSemartTheme();
  const discount = discountPercent(product.mrp, product.price);
  const lowStock =
    typeof product.stockQty === "number" &&
    typeof product.lowStockThreshold === "number" &&
    product.stockQty > 0 &&
    product.stockQty <= product.lowStockThreshold;

  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.line }]}>
      <TouchableOpacity
        style={[styles.imageContainer, { backgroundColor: colors.imageWell }]}
        onPress={() => router.push(`/product/${product.slug}`)}
        activeOpacity={0.85}
      >
        {discount > 0 ? (
          <View style={[styles.discountBadge, { backgroundColor: colors.greenBg }]}>
            <Text style={[styles.discountText, { color: colors.green }]}>{discount}% OFF</Text>
          </View>
        ) : null}

        {product.imageUrl ? (
          <Image
            source={{ uri: product.imageUrl }}
            style={styles.productImage}
            resizeMode="contain"
          />
        ) : (
          <Text style={styles.emojiFallback}>{product.emoji || "📦"}</Text>
        )}
      </TouchableOpacity>

      <TouchableOpacity
        onPress={() => router.push(`/product/${product.slug}`)}
        activeOpacity={0.85}
      >
        <Text style={[styles.productTitle, { color: colors.text }]} numberOfLines={2}>
          {product.name}
        </Text>
      </TouchableOpacity>

      <Text style={[styles.unitText, { color: colors.muted }]} numberOfLines={1}>
        {product.unit}
        {lowStock ? ` · Only ${product.stockQty} left` : ""}
      </Text>

      <View style={styles.footerRow}>
        <View style={styles.priceContainer}>
          <Text style={[styles.priceText, { color: colors.text }]}>
            {formatMoney(product.price)}
          </Text>
          {discount > 0 ? (
            <Text style={[styles.mrpText, { color: colors.muted }]}>
              {formatMoney(product.mrp)}
            </Text>
          ) : null}
        </View>

        <View style={styles.buttonWrapper}>
          <AddToCartButton product={product} size="sm" />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: SEMART_COLORS.white,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    borderRadius: 17,
    padding: 10,
    margin: 4,
    flex: 1,
  },
  imageContainer: {
    height: 104,
    backgroundColor: SEMART_COLORS.imageWell,
    borderRadius: 12,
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
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 5,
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
  emojiFallback: {
    fontSize: 42,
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
    fontSize: 15,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  mrpText: {
    fontSize: 10,
    fontWeight: "600",
    color: "#89919b",
    textDecorationLine: "line-through",
  },
  buttonWrapper: {
    minWidth: 64,
  },
});
