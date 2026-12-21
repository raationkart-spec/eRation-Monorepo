import React, { useState, useEffect } from "react";
import { View, Text, StyleSheet, FlatList } from "react-native";
import { Flame, Clock } from "lucide-react-native";
import type { FlashDeal } from "../lib/types";
import { SEMART_COLORS, RADII, SPACING, TABULAR_NUMS } from "../lib/theme";
import { ProductCard } from "./ProductCard";

interface FlashDealsProps {
  deals: FlashDeal[];
}

export function FlashDeals({ deals }: FlashDealsProps) {
  const [timeLeft, setTimeLeft] = useState({ hours: 2, minutes: 45, seconds: 30 });

  useEffect(() => {
    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev.seconds > 0) return { ...prev, seconds: prev.seconds - 1 };
        if (prev.minutes > 0) return { ...prev, minutes: 59, seconds: 59 };
        if (prev.hours > 0) return { hours: prev.hours - 1, minutes: 59, seconds: 59 };
        return prev;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  if (!deals || deals.length === 0) return null;

  const pad = (n: number) => n.toString().padStart(2, "0");

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Flame size={20} color={SEMART_COLORS.red} fill="#fca5a5" />
          <Text style={styles.title}>Flash Deals</Text>
        </View>

        <View style={styles.timerBadge}>
          <Clock size={12} color={SEMART_COLORS.red} />
          <Text style={styles.timerText}>
            Ends in {pad(timeLeft.hours)}:{pad(timeLeft.minutes)}:{pad(timeLeft.seconds)}
          </Text>
        </View>
      </View>

      <FlatList
        horizontal
        data={deals.filter((d) => Boolean(d.product))}
        keyExtractor={(item) => item.id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        renderItem={({ item: deal }) => (
          <View style={styles.cardWrapper}>
            <ProductCard product={{ ...deal.product, price: deal.salePrice }} />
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
    backgroundColor: SEMART_COLORS.redBg,
    borderRadius: RADII.lg,
    paddingVertical: SPACING.md,
    borderWidth: 1,
    borderColor: SEMART_COLORS.redBorder,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  title: {
    fontSize: 16,
    fontWeight: "900",
    color: "#991b1b",
  },
  timerBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SEMART_COLORS.white,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADII.md,
    gap: 4,
    borderWidth: 1,
    borderColor: SEMART_COLORS.redBorder,
  },
  timerText: {
    ...TABULAR_NUMS,
    fontSize: 11,
    fontWeight: "800",
    color: SEMART_COLORS.red,
  },
  scrollContent: {
    paddingHorizontal: SPACING.md,
  },
  cardWrapper: {
    width: 168,
  },
});
