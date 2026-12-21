import React from "react";
import { View, Text, StyleSheet, TouchableOpacity, Linking, Platform } from "react-native";
import Constants from "expo-constants";
import { ArrowUpCircle } from "lucide-react-native";
import { useCatalogStore } from "../store/useCatalogStore";

const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.semart.app";

export function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

export function ForceUpdateGate({ children }: { children: React.ReactNode }) {
  const minAppVersion = useCatalogStore((s) => s.minAppVersion);
  const currentVersion = Constants.expoConfig?.version ?? "1.1.0";

  const needsUpdate =
    Boolean(minAppVersion) &&
    compareSemver(currentVersion, minAppVersion!) < 0;

  if (!needsUpdate) {
    return <>{children}</>;
  }

  const handleUpdate = () => {
    const url = Platform.OS === "android" ? PLAY_STORE_URL : PLAY_STORE_URL;
    Linking.openURL(url).catch(() => {});
  };

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <View style={styles.iconBox}>
          <ArrowUpCircle size={40} color="#f65a0a" />
        </View>
        <Text style={styles.title}>Update Required</Text>
        <Text style={styles.body}>
          A newer version of Semart ({minAppVersion}) is required to continue. Please update the app from the Google Play Store.
        </Text>
        <TouchableOpacity style={styles.button} onPress={handleUpdate} activeOpacity={0.85}>
          <Text style={styles.buttonText}>Update on Play Store</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#FFF7EE",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#ffffff",
    borderRadius: 20,
    padding: 24,
    alignItems: "center",
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 4,
  },
  iconBox: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: "#FFF7EE",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  title: {
    fontSize: 20,
    fontWeight: "800",
    color: "#0f172a",
    marginBottom: 8,
    textAlign: "center",
  },
  body: {
    fontSize: 14,
    color: "#475569",
    textAlign: "center",
    lineHeight: 20,
    marginBottom: 22,
  },
  button: {
    width: "100%",
    backgroundColor: "#f65a0a",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  buttonText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
});
