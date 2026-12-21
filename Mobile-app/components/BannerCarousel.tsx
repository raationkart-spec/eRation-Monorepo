import React, { useState } from "react";
import { View, Text, StyleSheet, Dimensions, ScrollView } from "react-native";
import { Image } from "expo-image";
import { Zap } from "lucide-react-native";
import type { Banner } from "../lib/types";
import { SEMART_COLORS, RADII, SPACING } from "../lib/theme";

const { width: SCREEN_WIDTH } = Dimensions.get("window");
const CARD_WIDTH = SCREEN_WIDTH - 28;

interface BannerCarouselProps {
  banners: Banner[];
}

export function BannerCarousel({ banners }: BannerCarouselProps) {
  const activeBanners = banners.filter((b) => b.isActive);
  const [activeIndex, setActiveIndex] = useState(0);

  if (activeBanners.length === 0) return null;

  return (
    <View style={styles.container}>
      <ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        bounces={false}
        onMomentumScrollEnd={(e) => {
          const idx = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
          setActiveIndex(idx);
        }}
      >
        {activeBanners.map((banner) => (
          <View key={banner.id} style={styles.slideWrapper}>
            <View style={styles.card}>
              {banner.imageUrl ? (
                <Image
                  source={{ uri: banner.imageUrl }}
                  style={styles.bgImage}
                  contentFit="cover"
                  transition={200}
                  cachePolicy="memory-disk"
                />
              ) : null}
              <View style={styles.overlay} />
              <View style={styles.textContent}>
                <View style={styles.badge}>
                  <Zap size={12} color={SEMART_COLORS.white} fill={SEMART_COLORS.white} />
                  <Text style={styles.badgeText}>SEMART EXPRESS</Text>
                </View>
                <Text style={styles.title} numberOfLines={2}>
                  {banner.title}
                </Text>
                <Text style={styles.subtitle} numberOfLines={2}>
                  {banner.subtitle}
                </Text>
              </View>
            </View>
          </View>
        ))}
      </ScrollView>

      {activeBanners.length > 1 ? (
        <View style={styles.dotsRow}>
          {activeBanners.map((b, idx) => (
            <View
              key={b.id}
              style={[styles.dot, idx === activeIndex && styles.dotActive]}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginVertical: SPACING.sm,
    width: "100%",
  },
  slideWrapper: {
    width: SCREEN_WIDTH,
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    width: CARD_WIDTH,
    height: 142,
    borderRadius: RADII.xl,
    overflow: "hidden",
    backgroundColor: SEMART_COLORS.orangeDark,
    justifyContent: "flex-end",
    position: "relative",
  },
  bgImage: {
    ...StyleSheet.absoluteFillObject,
    width: "100%",
    height: "100%",
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(16, 27, 45, 0.45)",
  },
  textContent: {
    padding: SPACING.lg,
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "rgba(255, 255, 255, 0.25)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADII.md,
    gap: 4,
    marginBottom: 6,
  },
  badgeText: {
    color: SEMART_COLORS.white,
    fontSize: 9.5,
    fontWeight: "900",
    letterSpacing: 0.5,
  },
  title: {
    color: SEMART_COLORS.white,
    fontSize: 18,
    fontWeight: "900",
    lineHeight: 22,
  },
  subtitle: {
    color: SEMART_COLORS.borderLight,
    fontSize: 12,
    fontWeight: "600",
    marginTop: 2,
  },
  dotsRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
    marginTop: 8,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: SEMART_COLORS.line,
  },
  dotActive: {
    width: 16,
    backgroundColor: SEMART_COLORS.orange,
  },
});
