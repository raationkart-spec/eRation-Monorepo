import React from "react";
import { View, Text, StyleSheet, FlatList, TouchableOpacity } from "react-native";
import { useRouter } from "expo-router";
import { Image } from "expo-image";
import { RotateCcw, ShoppingBag, ListChecks } from "lucide-react-native";
import type { Product } from "../lib/types";
import { formatMoney } from "../lib/format";
import { SEMART_COLORS, RADII, SPACING, SHADOWS, TABULAR_NUMS } from "../lib/theme";
import { AddToCartButton } from "./AddToCartButton";

interface BuyItAgainProps {
  products: Product[];
}

export function BuyItAgain({ products }: BuyItAgainProps) {
  const router = useRouter();
  if (!products || products.length === 0) return null;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <RotateCcw size={16} color={SEMART_COLORS.orange} />
          <Text style={styles.title}>Buy It Again</Text>
        </View>
        <TouchableOpacity
          onPress={() => router.push("/lists" as any)}
          style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
        >
          <ListChecks size={13} color={SEMART_COLORS.orangeDark} />
          <Text style={styles.subtitle}>My Lists →</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        horizontal
        data={products.slice(0, 8)}
        keyExtractor={(item) => item.id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        renderItem={({ item: product }) => (
          <View style={styles.itemCard}>
            <View style={styles.imageBox}>
              {product.imageUrl ? (
                <Image
                  source={{ uri: product.imageUrl }}
                  style={styles.image}
                  contentFit="contain"
                  transition={150}
                  cachePolicy="memory-disk"
                />
              ) : product.emoji ? (
                <Text style={styles.emoji}>{product.emoji}</Text>
              ) : (
                <ShoppingBag size={24} color={SEMART_COLORS.subtle} />
              )}
            </View>
            <Text style={styles.name} numberOfLines={1}>
              {product.name}
            </Text>
            <Text style={styles.price}>{formatMoney(product.price)}</Text>
            <View style={styles.addWrapper}>
              <AddToCartButton product={product} size="sm" />
            </View>
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginVertical: SPACING.sm,
    marginHorizontal: SPACING.md + 2,
    backgroundColor: SEMART_COLORS.cream,
    borderRadius: RADII.lg,
    paddingVertical: SPACING.md,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: SPACING.lg,
    marginBottom: 10,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  title: {
    fontSize: 15,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  subtitle: {
    fontSize: 11,
    fontWeight: "700",
    color: SEMART_COLORS.orangeDark,
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    gap: 10,
  },
  itemCard: {
    backgroundColor: SEMART_COLORS.white,
    borderRadius: RADII.md,
    padding: SPACING.sm,
    width: 116,
    alignItems: "center",
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
    ...SHADOWS.card,
  },
  imageBox: {
    width: 64,
    height: 64,
    borderRadius: RADII.sm,
    backgroundColor: SEMART_COLORS.imageWell,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 6,
  },
  image: {
    width: "82%",
    height: "82%",
  },
  emoji: {
    fontSize: 28,
  },
  name: {
    fontSize: 11.5,
    fontWeight: "700",
    color: SEMART_COLORS.navy,
    textAlign: "center",
  },
  price: {
    ...TABULAR_NUMS,
    fontSize: 12.5,
    fontWeight: "900",
    color: SEMART_COLORS.orange,
    marginVertical: 4,
  },
  addWrapper: {
    width: "100%",
  },
});
