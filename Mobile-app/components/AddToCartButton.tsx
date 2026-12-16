import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { Plus, Minus } from "lucide-react-native";
import { useCartStore } from "../store/useCartStore";
import { SEMART_COLORS } from "../lib/theme";
import type { Product } from "../lib/types";

interface AddToCartButtonProps {
  product: Product;
  size?: "sm" | "md" | "lg";
}

export function AddToCartButton({ product, size = "md" }: AddToCartButtonProps) {
  const items = useCartStore((s) => s.items);
  const setQty = useCartStore((s) => s.setQty);
  const add = useCartStore((s) => s.add);

  const cartItem = items.find((i) => i.productId === product.id);
  const quantity = cartItem ? cartItem.quantity : 0;
  const maxStock =
    typeof product.stockQty === "number" ? Math.min(20, Math.max(0, product.stockQty)) : 20;
  const atMaxStock = quantity >= maxStock;
  const isOutOfStock = product.availability
    ? product.availability === "OUT_OF_STOCK"
    : typeof product.stockQty === "number"
    ? product.stockQty <= 0
    : false;

  if (isOutOfStock) {
    return (
      <View style={[styles.outOfStockBadge, size === "sm" && styles.smHeight]}>
        <Text style={styles.outOfStockText}>NO STOCK</Text>
      </View>
    );
  }

  if (quantity === 0) {
    return (
      <TouchableOpacity
        style={[styles.addBtn, size === "sm" && styles.smHeight]}
        onPress={() => add(product.id, product)}
        activeOpacity={0.8}
      >
        <Text style={styles.addBtnText}>ADD</Text>
        <Plus size={13} color={SEMART_COLORS.orange} strokeWidth={2.8} />
      </TouchableOpacity>
    );
  }

  return (
    <View style={[styles.stepperContainer, size === "sm" && styles.smHeight]}>
      <TouchableOpacity
        style={styles.stepperBtn}
        onPress={() => setQty(product.id, quantity - 1, product)}
        activeOpacity={0.7}
      >
        <Minus size={13} color={SEMART_COLORS.orange} strokeWidth={2.8} />
      </TouchableOpacity>
      <Text style={styles.quantityText}>{quantity}</Text>
      <TouchableOpacity
        style={[styles.stepperBtn, atMaxStock && styles.stepperBtnDisabled]}
        onPress={() => setQty(product.id, Math.min(maxStock, quantity + 1), product)}
        disabled={atMaxStock}
        activeOpacity={0.7}
      >
        <Plus size={13} color={SEMART_COLORS.orange} strokeWidth={2.8} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  addBtn: {
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
    borderRadius: 9,
    height: 34,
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
    borderRadius: 9,
    height: 34,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 3,
  },
  stepperBtn: {
    width: 22,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  stepperBtnDisabled: {
    opacity: 0.3,
  },
  quantityText: {
    color: SEMART_COLORS.orange,
    fontSize: 13,
    fontWeight: "900",
    paddingHorizontal: 3,
  },
  outOfStockBadge: {
    backgroundColor: "#f4f5f4",
    borderRadius: 9,
    height: 34,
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
    height: 30,
  },
});
