import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { Truck, Sparkles } from "lucide-react-native";
import { formatMoney } from "../lib/format";
import { SEMART_COLORS, RADII, SPACING, SHADOWS, TABULAR_NUMS } from "../lib/theme";
import type { CartItem, Product } from "../lib/types";

interface BillSummaryProps {
  items: CartItem[];
  products: Product[];
  appliedDiscount?: number;
  appliedTokenDiscount?: number;
  appliedTokens?: number;
  deliveryFee?: number;
  freeDeliveryThreshold?: number;
  platformFee?: number;
}

export function BillSummary({
  items,
  products,
  appliedDiscount = 0,
  appliedTokenDiscount = 0,
  appliedTokens = 0,
  deliveryFee = 3900, // ₹39
  freeDeliveryThreshold = 39900, // ₹399
  platformFee = 200, // ₹2
}: BillSummaryProps) {
  const { itemTotal, mrpSavings } = items.reduce(
    (acc, item) => {
      const prod = products.find((p) => p.id === item.productId) || item.product;
      const price = item.overridePrice ?? prod?.price ?? 0;
      const mrp = prod?.mrp ?? price;
      const lineTotal = Math.round(price * item.quantity);
      const lineMrp = Math.round(Math.max(mrp, price) * item.quantity);
      return {
        itemTotal: acc.itemTotal + lineTotal,
        mrpSavings: acc.mrpSavings + Math.max(0, lineMrp - lineTotal),
      };
    },
    { itemTotal: 0, mrpSavings: 0 }
  );

  const totalSavings = mrpSavings + appliedDiscount + appliedTokenDiscount;

  const isFreeDelivery = itemTotal >= freeDeliveryThreshold;
  const actualDeliveryFee = isFreeDelivery ? 0 : deliveryFee;
  const progressPercent = Math.min(
    100,
    Math.round((itemTotal / Math.max(1, freeDeliveryThreshold)) * 100)
  );
  const remainingForFree = Math.max(0, freeDeliveryThreshold - itemTotal);

  const grandTotal = Math.max(
    0,
    itemTotal + actualDeliveryFee + platformFee - appliedDiscount - appliedTokenDiscount
  );

  return (
    <View style={styles.card}>
      <View style={styles.titleRow}>
        <Text style={styles.title}>Bill Details</Text>
        {totalSavings > 0 ? (
          <View style={styles.savedPill}>
            <Sparkles size={12} color={SEMART_COLORS.green} />
            <Text style={styles.savedPillText}>You saved {formatMoney(totalSavings)}</Text>
          </View>
        ) : null}
      </View>

      {/* Free Delivery Nudge */}
      <View style={[styles.nudgeBox, isFreeDelivery && styles.nudgeBoxFree]}>
        <View style={styles.nudgeHeader}>
          <Truck
            size={16}
            color={isFreeDelivery ? SEMART_COLORS.green : SEMART_COLORS.orange}
          />
          <Text style={[styles.nudgeText, isFreeDelivery && styles.freeText]}>
            {isFreeDelivery
              ? "Free delivery unlocked!"
              : `Add ${formatMoney(remainingForFree)} more for FREE delivery`}
          </Text>
        </View>
        <View style={[styles.progressBg, isFreeDelivery && styles.progressBgFree]}>
          <View
            style={[
              styles.progressFill,
              isFreeDelivery && styles.progressFillFree,
              { width: `${progressPercent}%` },
            ]}
          />
        </View>
      </View>

      <View style={styles.row}>
        <Text style={styles.label}>Item Total</Text>
        <Text style={styles.value}>{formatMoney(itemTotal)}</Text>
      </View>

      {mrpSavings > 0 ? (
        <View style={styles.row}>
          <Text style={styles.discountLabel}>MRP Savings</Text>
          <Text style={styles.discountValue}>-{formatMoney(mrpSavings)}</Text>
        </View>
      ) : null}

      <View style={styles.row}>
        <Text style={styles.label}>Delivery Fee</Text>
        <Text style={[styles.value, isFreeDelivery && styles.freeText]}>
          {isFreeDelivery ? "FREE" : formatMoney(deliveryFee)}
        </Text>
      </View>

      <View style={styles.row}>
        <Text style={styles.label}>Handling & Platform Fee</Text>
        <Text style={styles.value}>{formatMoney(platformFee)}</Text>
      </View>

      {appliedDiscount > 0 ? (
        <View style={styles.row}>
          <Text style={styles.discountLabel}>Coupon Savings</Text>
          <Text style={styles.discountValue}>-{formatMoney(appliedDiscount)}</Text>
        </View>
      ) : null}

      {appliedTokenDiscount > 0 ? (
        <View style={styles.row}>
          <Text style={styles.tokenDiscountLabel}>QuickCoins ({appliedTokens} coins)</Text>
          <Text style={styles.tokenDiscountValue}>-{formatMoney(appliedTokenDiscount)}</Text>
        </View>
      ) : null}

      <View style={styles.divider} />

      <View style={styles.row}>
        <Text style={styles.totalLabel}>To Pay</Text>
        <Text style={styles.totalValue}>{formatMoney(grandTotal)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: SEMART_COLORS.white,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    borderRadius: RADII.lg,
    padding: SPACING.lg,
    marginVertical: SPACING.sm,
    ...SHADOWS.card,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: SPACING.md,
    gap: SPACING.sm,
  },
  title: {
    fontSize: 15,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  savedPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: SEMART_COLORS.greenBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.greenBorder,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADII.pill,
  },
  savedPillText: {
    ...TABULAR_NUMS,
    fontSize: 11,
    fontWeight: "900",
    color: SEMART_COLORS.green,
  },
  nudgeBox: {
    backgroundColor: SEMART_COLORS.cream,
    borderRadius: RADII.md,
    padding: 10,
    marginBottom: SPACING.md,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
  },
  nudgeBoxFree: {
    backgroundColor: SEMART_COLORS.greenBg,
    borderColor: SEMART_COLORS.greenBorder,
  },
  nudgeHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 6,
  },
  nudgeText: {
    ...TABULAR_NUMS,
    fontSize: 11.5,
    fontWeight: "800",
    color: SEMART_COLORS.orangeDark,
  },
  freeText: {
    color: SEMART_COLORS.green,
    fontWeight: "900",
  },
  progressBg: {
    height: 6,
    backgroundColor: SEMART_COLORS.orangeSoftBorder,
    borderRadius: 3,
    overflow: "hidden",
  },
  progressBgFree: {
    backgroundColor: SEMART_COLORS.greenBorder,
  },
  progressFill: {
    height: "100%",
    backgroundColor: SEMART_COLORS.orange,
    borderRadius: 3,
  },
  progressFillFree: {
    backgroundColor: SEMART_COLORS.green,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginVertical: 4,
  },
  label: {
    fontSize: 12.5,
    color: SEMART_COLORS.muted,
    fontWeight: "600",
  },
  value: {
    ...TABULAR_NUMS,
    fontSize: 12.5,
    color: SEMART_COLORS.navy,
    fontWeight: "800",
  },
  discountLabel: {
    fontSize: 12.5,
    color: SEMART_COLORS.green,
    fontWeight: "700",
  },
  discountValue: {
    ...TABULAR_NUMS,
    fontSize: 12.5,
    color: SEMART_COLORS.green,
    fontWeight: "900",
  },
  tokenDiscountLabel: {
    fontSize: 12.5,
    color: SEMART_COLORS.amber,
    fontWeight: "700",
  },
  tokenDiscountValue: {
    ...TABULAR_NUMS,
    fontSize: 12.5,
    color: SEMART_COLORS.amber,
    fontWeight: "900",
  },
  divider: {
    height: 1,
    backgroundColor: SEMART_COLORS.line,
    marginVertical: SPACING.sm,
  },
  totalLabel: {
    fontSize: 15.5,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  totalValue: {
    ...TABULAR_NUMS,
    fontSize: 17,
    fontWeight: "900",
    color: SEMART_COLORS.orange,
  },
});
