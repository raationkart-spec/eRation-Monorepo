import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { useRouter, usePathname } from "expo-router";
import { useCartStore } from "../store/useCartStore";
import { useCatalogStore } from "../store/useCatalogStore";
import { formatMoney, getCartBadgeCount } from "../lib/format";
import { SEMART_COLORS, RADII, SHADOWS, TABULAR_NUMS } from "../lib/theme";

export function FloatingCartBar() {
  const router = useRouter();
  const pathname = usePathname();
  const items = useCartStore((s) => s.items);
  const products = useCatalogStore((s) => s.products);

  const totalCount = getCartBadgeCount(items);

  const totalItemPrice = items.reduce((sum, item) => {
    const prod = products.find((p) => p.id === item.productId) || item.product;
    const price = item.overridePrice ?? prod?.price ?? 0;
    return sum + Math.round(price * item.quantity);
  }, 0);

  const isHiddenRoute =
    pathname.includes("/cart") ||
    pathname.includes("/checkout") ||
    pathname.includes("/login") ||
    pathname.includes("/verify");

  if (totalCount === 0 || totalItemPrice === 0 || isHiddenRoute) {
    return null;
  }

  return (
    <View style={styles.floatingContainer} pointerEvents="box-none">
      <TouchableOpacity
        style={styles.cartBar}
        onPress={() => router.push("/(tabs)/cart")}
        activeOpacity={0.9}
        accessibilityRole="button"
        accessibilityLabel={`View cart: ${totalCount} ${totalCount === 1 ? "item" : "items"}, ${formatMoney(totalItemPrice)}`}
      >
        <Text style={styles.leftText}>
          {totalCount} {totalCount === 1 ? "item" : "items"} · {formatMoney(totalItemPrice)}
        </Text>
        <Text style={styles.rightText}>View cart →</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  floatingContainer: {
    position: "absolute",
    bottom: 68,
    left: 16,
    right: 16,
    zIndex: 999,
    elevation: 10,
  },
  cartBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: SEMART_COLORS.orange,
    borderRadius: RADII.lg - 1,
    minHeight: 48,
    paddingHorizontal: 18,
    paddingVertical: 13,
    ...SHADOWS.floating,
  },
  leftText: {
    ...TABULAR_NUMS,
    color: SEMART_COLORS.white,
    fontSize: 14,
    fontWeight: "800",
  },
  rightText: {
    color: SEMART_COLORS.white,
    fontSize: 14,
    fontWeight: "900",
  },
});
