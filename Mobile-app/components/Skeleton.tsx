import React, { useEffect, useRef } from "react";
import { View, Animated, StyleSheet, type ViewStyle } from "react-native";
import { SEMART_COLORS, RADII, SPACING } from "../lib/theme";

interface SkeletonBoxProps {
  width?: number | `${number}%`;
  height: number;
  borderRadius?: number;
  style?: ViewStyle;
}

export function SkeletonBox({
  width = "100%",
  height,
  borderRadius = RADII.sm,
  style,
}: SkeletonBoxProps) {
  const opacity = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.9,
          duration: 650,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0.45,
          duration: 650,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return (
    <Animated.View
      style={[
        styles.box,
        { width, height, borderRadius, opacity },
        style,
      ]}
    />
  );
}

export function ProductGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <View style={styles.grid}>
      {Array.from({ length: count }).map((_, idx) => (
        <View key={idx} style={styles.gridItem}>
          <View style={styles.card}>
            <SkeletonBox height={104} borderRadius={RADII.md} />
            <SkeletonBox height={14} width="90%" style={styles.mtSm} />
            <SkeletonBox height={12} width="55%" style={styles.mtXs} />
            <View style={styles.rowBetween}>
              <SkeletonBox height={18} width={48} />
              <SkeletonBox height={30} width={66} borderRadius={RADII.sm} />
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

export function HomeSkeleton() {
  return (
    <View style={styles.homeWrap}>
      <SkeletonBox height={110} borderRadius={RADII.xl} />
      <View style={styles.catRow}>
        {Array.from({ length: 5 }).map((_, i) => (
          <View key={i} style={styles.catItem}>
            <SkeletonBox width={64} height={64} borderRadius={RADII.lg} />
            <SkeletonBox width={52} height={10} style={styles.mtXs} />
          </View>
        ))}
      </View>
      <SkeletonBox height={18} width={150} style={styles.mtLg} />
      <ProductGridSkeleton count={4} />
    </View>
  );
}

export function OrderListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <View style={styles.orderWrap}>
      {Array.from({ length: count }).map((_, idx) => (
        <View key={idx} style={styles.orderCard}>
          <View style={styles.rowBetween}>
            <View style={{ gap: 6 }}>
              <SkeletonBox width={120} height={15} />
              <SkeletonBox width={90} height={11} />
            </View>
            <SkeletonBox width={88} height={24} borderRadius={RADII.pill} />
          </View>
          <View style={styles.divider} />
          <View style={styles.rowBetween}>
            <SkeletonBox width={100} height={14} />
            <SkeletonBox width={110} height={28} borderRadius={RADII.sm} />
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: SEMART_COLORS.line,
  },
  homeWrap: {
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  catRow: {
    flexDirection: "row",
    gap: SPACING.md,
    marginTop: SPACING.xs,
  },
  catItem: {
    alignItems: "center",
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginHorizontal: -4,
    marginTop: SPACING.xs,
  },
  gridItem: {
    width: "50%",
    padding: 4,
  },
  card: {
    backgroundColor: SEMART_COLORS.white,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    padding: 10,
  },
  mtXs: {
    marginTop: 6,
  },
  mtSm: {
    marginTop: 8,
  },
  mtLg: {
    marginTop: 12,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 10,
  },
  orderWrap: {
    padding: SPACING.md,
    gap: SPACING.md,
  },
  orderCard: {
    backgroundColor: SEMART_COLORS.white,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    padding: 14,
  },
  divider: {
    height: 1,
    backgroundColor: SEMART_COLORS.borderLight,
    marginVertical: 10,
  },
});
