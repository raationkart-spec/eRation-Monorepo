import React, { useEffect, useState } from "react";
import { Linking, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Constants from "expo-constants";
import { API_BASE_URL } from "../lib/api";
import { isBelowMinimum } from "../lib/semver";

const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.semart.app";

/**
 * Blocking "Update required" screen (P5-6). Reads `minAppVersion` from /api/config and
 * compares it with the installed native version (expo-constants). Fails OPEN: if the
 * config can't be fetched the app keeps working, so an outage never locks customers out.
 */
export function ForceUpdateGate() {
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (__DEV__) return;
    const installed = Constants.expoConfig?.version ?? "0.0.0";
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = setTimeout(() => controller?.abort(), 8000);
    fetch(`${API_BASE_URL}/api/config`, { signal: controller?.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setBlocked(isBelowMinimum(installed, data?.minAppVersion)))
      .catch(() => {})
      .finally(() => clearTimeout(timer));
    return () => clearTimeout(timer);
  }, []);

  if (!blocked) return null;
  return (
    <View style={styles.overlay} accessibilityViewIsModal>
      <Text style={styles.title}>Update required</Text>
      <Text style={styles.body}>
        This version of the app is no longer supported. Please update to keep ordering.
      </Text>
      <TouchableOpacity style={styles.button} onPress={() => Linking.openURL(PLAY_STORE_URL)}>
        <Text style={styles.buttonText}>{Platform.OS === "android" ? "Update on Play Store" : "Update now"}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFillObject, zIndex: 9999, backgroundColor: "#ffffff", alignItems: "center", justifyContent: "center", padding: 32 },
  title: { fontSize: 24, fontWeight: "800", color: "#1a1a1a", marginBottom: 12 },
  body: { fontSize: 15, color: "#555", textAlign: "center", marginBottom: 28 },
  button: { backgroundColor: "#f65a0a", paddingHorizontal: 28, paddingVertical: 14, borderRadius: 12 },
  buttonText: { color: "#fff", fontWeight: "700", fontSize: 16 },
});
