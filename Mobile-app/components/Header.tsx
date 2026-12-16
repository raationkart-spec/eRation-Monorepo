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
import { useSemartTheme } from "../store/useThemeStore";
import { SEMART_COLORS } from "../lib/theme";

const SEMART_LOGO = require("../assets/semart-logo.png");

interface HeaderProps {
  onOpenLocationModal: () => void;
  showSearch?: boolean;
}

export function Header({ onOpenLocationModal, showSearch = true }: HeaderProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { pincode, city } = useLocationStore();
  const { colors } = useSemartTheme();

  const topPadding = Math.max(
    insets.top,
    Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12
  );

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: topPadding + 8,
          backgroundColor: colors.surface,
          borderBottomColor: colors.line,
        },
      ]}
    >
      <View style={styles.topRow}>
        <TouchableOpacity
          style={styles.brandRow}
          onPress={() => router.push("/(tabs)")}
          activeOpacity={0.8}
        >
          <Image source={SEMART_LOGO} style={styles.brandLogo} resizeMode="contain" />
          <Text style={[styles.brandText, { color: colors.text }]}>
            Semart<Text style={styles.brandDot}>.</Text>
          </Text>
        </TouchableOpacity>

        <View style={styles.topRight}>
          <View
            style={[
              styles.deliveryBadge,
              {
                backgroundColor: colors.orangeSoftBg,
                borderColor: colors.orangeSoftBorder,
              },
            ]}
          >
            <Zap size={11} color={colors.orange} fill={colors.orange} />
            <Text style={styles.deliveryTag}>10 min</Text>
          </View>

          <TouchableOpacity
            style={[
              styles.avatarBtn,
              { backgroundColor: colors.surface, borderColor: colors.line },
            ]}
            onPress={() => router.push("/(tabs)/profile")}
            activeOpacity={0.8}
          >
            <User size={18} color={colors.text} />
          </TouchableOpacity>
        </View>
      </View>

      <TouchableOpacity
        style={styles.locationBtn}
        onPress={onOpenLocationModal}
        activeOpacity={0.8}
      >
        <MapPin size={14} color={colors.orange} />
        <Text style={[styles.pincodeText, { color: colors.text }]} numberOfLines={1}>
          {pincode} · {city}
        </Text>
        <ChevronDown size={14} color={colors.muted} />
      </TouchableOpacity>

      {showSearch ? (
        <View
          style={[
            styles.searchBar,
            { backgroundColor: colors.searchBg, borderColor: colors.line },
          ]}
        >
          <TouchableOpacity
            style={styles.searchTapArea}
            onPress={() => router.push("/search")}
            activeOpacity={0.85}
          >
            <Search size={16} color={colors.muted} />
            <Text style={[styles.searchPlaceholder, { color: colors.muted }]}>
              Search milk, tea, dal, pasta…
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.voiceBtn, { backgroundColor: colors.orangeSoftBg }]}
            onPress={() => router.push("/search?autoVoice=1")}
            activeOpacity={0.75}
            accessibilityLabel="Voice Search"
            accessibilityRole="button"
          >
            <Mic size={16} color={colors.orange} />
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: SEMART_COLORS.white,
    paddingHorizontal: 18,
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
    borderRadius: 999,
  },
  deliveryTag: {
    fontSize: 11,
    fontWeight: "800",
    color: SEMART_COLORS.orange,
  },
  locationBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 8,
    paddingVertical: 2,
  },
  pincodeText: {
    flexShrink: 1,
    fontSize: 12.5,
    fontWeight: "700",
    color: SEMART_COLORS.navy,
  },
  avatarBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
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
    borderRadius: 14,
    paddingLeft: 14,
    paddingRight: 6,
    height: 44,
    marginTop: 12,
  },
  searchTapArea: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    height: "100%",
  },
  voiceBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    alignItems: "center",
    justifyContent: "center",
  },
  searchPlaceholder: {
    fontSize: 13,
    fontWeight: "600",
    color: SEMART_COLORS.muted,
  },
});
