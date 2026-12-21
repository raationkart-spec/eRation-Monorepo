import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { Plus, Minus } from "lucide-react-native";
import { useCartStore } from "../store/useCartStore";
import {
  formatCartQty,
  getProductMaxCartQty,
  getProductStep,
  isProductOutOfStock,
} from "../lib/format";
import { SEMART_COLORS, RADII, TABULAR_NUMS } from "../lib/theme";
import type { Product } from "../lib/types";

interface AddToCartButtonProps {
  product: Product;
  size?: "sm" | "md" | "lg";
}

export function AddToCartButton({ product, size = "md" }: AddToCartButtonProps) {
  const quantity = useCartStore(
    (s) => s.items.find((i) => i.productId === product.id)?.quantity ?? 0
  );
  const setQty = useCartStore((s) => s.setQty);
  const add = useCartStore((s) => s.add);

  const step = getProductStep(product);
  const maxStock = getProductMaxCartQty(product);
  const atMaxStock = quantity + 1e-6 >= maxStock;
  const outOfStock = isProductOutOfStock(product);

  const hitSlop =
    size === "sm"
      ? { top: 8, bottom: 8, left: 6, right: 6 }
      : { top: 4, bottom: 4, left: 4, right: 4 };

  if (outOfStock) {
    return (
      <View
        style={[
          styles.outOfStockBadge,
          size === "sm" && styles.smHeight,
          size === "lg" && styles.lgHeight,
        ]}
        accessibilityLabel={`${product.name} is out of stock`}
      >
        <Text style={styles.outOfStockText}>NO STOCK</Text>
      </View>
    );
  }

  if (quantity === 0) {
    return (
      <TouchableOpacity
        style={[
          styles.addBtn,
          size === "sm" && styles.smHeight,
          size === "lg" && styles.lgHeight,
        ]}
        onPress={() => add(product.id, product)}
        activeOpacity={0.75}
        hitSlop={hitSlop}
        accessibilityRole="button"
        accessibilityLabel={`Add ${product.name} to cart`}
      >
        <Text style={[styles.addBtnText, size === "lg" && styles.lgText]}>ADD</Text>
        <Plus size={size === "lg" ? 15 : 13} color={SEMART_COLORS.orange} strokeWidth={2.8} />
      </TouchableOpacity>
    );
  }

  const qtyLabel = formatCartQty(quantity, product);

  return (
    <View
      style={[
        styles.stepperContainer,
        size === "sm" && styles.smHeight,
        size === "lg" && styles.lgHeight,
      ]}
    >
      <TouchableOpacity
        style={[styles.stepperBtn, size === "lg" && styles.lgStepperBtn]}
        onPress={() => setQty(product.id, quantity - step, product)}
        activeOpacity={0.7}
        hitSlop={hitSlop}
        accessibilityRole="button"
        accessibilityLabel={`Decrease quantity of ${product.name}`}
      >
        <Minus size={size === "lg" ? 16 : 13} color={SEMART_COLORS.orange} strokeWidth={2.8} />
      </TouchableOpacity>
      <Text
        style={[styles.quantityText, size === "lg" && styles.lgText]}
        numberOfLines={1}
        accessibilityLabel={`Quantity ${qtyLabel}`}
      >
        {qtyLabel}
      </Text>
      <TouchableOpacity
        style={[
          styles.stepperBtn,
          size === "lg" && styles.lgStepperBtn,
          atMaxStock && styles.stepperBtnDisabled,
        ]}
        onPress={() => setQty(product.id, Math.min(maxStock, quantity + step), product)}
        disabled={atMaxStock}
        activeOpacity={0.7}
        hitSlop={hitSlop}
        accessibilityRole="button"
        accessibilityLabel={`Increase quantity of ${product.name}`}
      >
        <Plus size={size === "lg" ? 16 : 13} color={SEMART_COLORS.orange} strokeWidth={2.8} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  addBtn: {
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
    borderRadius: RADII.sm + 1,
    height: 36,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingHorizontal: 10,
  },
  addBtnText: {
    color: SEMART_COLORS.orange,
    fontSize: 12,
    fontWeight: "900",
  },
  stepperContainer: {
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
    borderRadius: RADII.sm + 1,
    height: 36,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 3,
  },
  stepperBtn: {
    width: 24,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  lgStepperBtn: {
    width: 34,
    height: 38,
  },
  stepperBtnDisabled: {
    opacity: 0.3,
  },
  quantityText: {
    ...TABULAR_NUMS,
    color: SEMART_COLORS.orange,
    fontSize: 12.5,
    fontWeight: "900",
    paddingHorizontal: 3,
    flexShrink: 1,
  },
  outOfStockBadge: {
    backgroundColor: SEMART_COLORS.searchBg,
    borderRadius: RADII.sm + 1,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  outOfStockText: {
    color: SEMART_COLORS.muted,
    fontSize: 9,
    fontWeight: "800",
  },
  smHeight: {
    height: 32,
  },
  lgHeight: {
    height: 44,
    borderRadius: RADII.md,
    paddingHorizontal: 14,
  },
  lgText: {
    fontSize: 14,
  },
});
