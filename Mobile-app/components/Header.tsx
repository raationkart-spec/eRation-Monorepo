import React from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  StatusBar,
  Image,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChevronDown, Search, User, Mic, MapPin, Zap } from "lucide-react-native";
import { useLocationStore } from "../store/useLocationStore";
import { SEMART_COLORS, SPACING, RADII } from "../lib/theme";

const SEMART_LOGO = require("../assets/semart-logo.png");

interface HeaderProps {
  onOpenLocationModal: () => void;
  showSearch?: boolean;
}

export function Header({ onOpenLocationModal, showSearch = true }: HeaderProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { pincode, city } = useLocationStore();

  const topPadding = Math.max(
    insets.top,
    Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12
  );

  return (
    <View style={[styles.container, { paddingTop: topPadding + 8 }]}>
      <View style={styles.topRow}>
        <TouchableOpacity
          style={styles.brandRow}
          onPress={() => router.push("/(tabs)")}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Semart Home"
        >
          <Image source={SEMART_LOGO} style={styles.brandLogo} resizeMode="contain" />
          <Text style={styles.brandText}>
            Semart<Text style={styles.brandDot}>.</Text>
          </Text>
        </TouchableOpacity>

        <View style={styles.topRight}>
          <View style={styles.deliveryBadge} accessibilityLabel="10 minute delivery">
            <Zap size={11} color={SEMART_COLORS.orange} fill={SEMART_COLORS.orange} />
            <Text style={styles.deliveryTag}>10 min</Text>
          </View>

          <TouchableOpacity
            style={styles.avatarBtn}
            onPress={() => router.push("/(tabs)/profile")}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Account and Profile"
          >
            <User size={18} color={SEMART_COLORS.navy} />
          </TouchableOpacity>
        </View>
      </View>

      <TouchableOpacity
        style={styles.locationBtn}
        onPress={onOpenLocationModal}
        activeOpacity={0.75}
        hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
        accessibilityRole="button"
        accessibilityLabel={`Delivery location ${pincode} ${city}. Tap to change`}
      >
        <View style={styles.locationChip}>
          <MapPin size={13} color={SEMART_COLORS.orange} />
          <Text style={styles.pincodeText} numberOfLines={1}>
            {pincode} · {city}
          </Text>
          <ChevronDown size={14} color={SEMART_COLORS.muted} />
        </View>
      </TouchableOpacity>

      {showSearch ? (
        <View style={styles.searchBar}>
          <TouchableOpacity
            style={styles.searchTapArea}
            onPress={() => router.push("/search")}
            activeOpacity={0.85}
            accessibilityRole="search"
            accessibilityLabel="Search groceries like milk, tea, dal, pasta"
          >
            <Search size={16} color={SEMART_COLORS.muted} />
            <Text style={styles.searchPlaceholder} numberOfLines={1}>
              Search milk, atta, tea, dal…
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.voiceBtn}
            onPress={() => router.push("/search?autoVoice=1")}
            activeOpacity={0.75}
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            accessibilityLabel="Voice Search"
            accessibilityRole="button"
          >
            <Mic size={16} color={SEMART_COLORS.orange} />
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: SEMART_COLORS.white,
    paddingHorizontal: SPACING.lg,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: SEMART_COLORS.line,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 40,
  },
  brandLogo: {
    width: 30,
    height: 28,
  },
  brandText: {
    fontSize: 21,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
    letterSpacing: -0.8,
  },
  brandDot: {
    color: SEMART_COLORS.orange,
  },
  topRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  deliveryBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADII.pill,
  },
  deliveryTag: {
    fontSize: 11,
    fontWeight: "800",
    color: SEMART_COLORS.orange,
  },
  locationBtn: {
    marginTop: 6,
    alignSelf: "flex-start",
    minHeight: 34,
    justifyContent: "center",
  },
  locationChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: SEMART_COLORS.surface,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    borderRadius: RADII.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  pincodeText: {
    flexShrink: 1,
    fontSize: 12.5,
    fontWeight: "700",
    color: SEMART_COLORS.navy,
  },
  avatarBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: SEMART_COLORS.white,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    alignItems: "center",
    justifyContent: "center",
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SEMART_COLORS.searchBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    borderRadius: RADII.md + 2,
    paddingLeft: 14,
    paddingRight: 5,
    height: 46,
    marginTop: 10,
  },
  searchTapArea: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    height: "100%",
  },
  voiceBtn: {
    width: 38,
    height: 38,
    borderRadius: RADII.sm + 2,
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    alignItems: "center",
    justifyContent: "center",
  },
  searchPlaceholder: {
    fontSize: 13.5,
    fontWeight: "600",
    color: SEMART_COLORS.muted,
    flex: 1,
  },
});
