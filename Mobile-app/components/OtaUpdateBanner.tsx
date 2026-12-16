import React, { useEffect, useRef, useState } from "react";
import { AppState, TouchableOpacity, Text, StyleSheet, View } from "react-native";
import { useSegments } from "expo-router";
import * as Updates from "expo-updates";

const CHECK_INTERVAL_MS = 15 * 60 * 1000; // Check at most once every 15 minutes on resume

/**
 * Non-blocking OTA update banner powered by expo-updates.
 * - Strictly skipped in development (`__DEV__`) or when `Updates.isEnabled` is false.
 * - Suppressed on `/checkout` and `/scanner` so an active order is never interrupted.
 * - Downloads silently in background; user can tap to reload immediately or let it apply on next cold start.
 */
export function OtaUpdateBanner() {
  const segments = useSegments();
  const [updateReady, setUpdateReady] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const lastCheckedRef = useRef<number>(0);

  const currentRoot = segments[0] as string | undefined;
  const isSensitiveScreen = currentRoot === "checkout" || currentRoot === "scanner";

  useEffect(() => {
    if (__DEV__ || !Updates.isEnabled) return;

    const checkAndFetch = async () => {
      const now = Date.now();
      if (now - lastCheckedRef.current < CHECK_INTERVAL_MS) return;
      lastCheckedRef.current = now;

      try {
        const res = await Updates.checkForUpdateAsync();
        if (res.isAvailable) {
          const fetched = await Updates.fetchUpdateAsync();
          if (fetched.isNew) {
            setUpdateReady(true);
            setDismissed(false);
          }
        }
      } catch {
        // Swallow offline or transient update errors silently
      }
    };

    checkAndFetch();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        checkAndFetch();
      }
    });

    return () => sub.remove();
  }, []);

  if (!updateReady || dismissed || isSensitiveScreen) return null;

  return (
    <View style={styles.wrapper} pointerEvents="box-none">
      <View style={styles.banner}>
        <TouchableOpacity
          style={styles.reloadArea}
          onPress={() => {
            Updates.reloadAsync().catch(() => {});
          }}
          activeOpacity={0.85}
        >
          <Text style={styles.text}>New update ready — Tap to refresh</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setDismissed(true)} style={styles.closeBtn}>
          <Text style={styles.closeText}>✕</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: "absolute",
    top: 48,
    left: 16,
    right: 16,
    zIndex: 999,
    alignItems: "center",
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#0f172a",
    borderRadius: 999,
    paddingVertical: 8,
    paddingLeft: 16,
    paddingRight: 10,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 6,
  },
  reloadArea: {
    paddingRight: 10,
  },
  text: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "700",
  },
  closeBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  closeText: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "700",
  },
});
