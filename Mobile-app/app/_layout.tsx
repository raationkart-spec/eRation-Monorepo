import "react-native-url-polyfill/auto";
import React, { useEffect, useState } from "react";
import { View, StyleSheet, ActivityIndicator } from "react-native";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useAuthStore } from "../store/useAuthStore";
import { FloatingCartBar } from "../components/FloatingCartBar";
import { OtaUpdateBanner } from "../components/OtaUpdateBanner";
import { AnimatedSplash } from "../components/AnimatedSplash";
import { ForceUpdateGate } from "../components/ForceUpdateGate";

function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const segments = useSegments();
  const user = useAuthStore((s) => s.user);
  const [isHydrated, setIsHydrated] = useState(false);

  useEffect(() => {
    // Check if store is already hydrated
    if (useAuthStore.persist.hasHydrated()) {
      setIsHydrated(true);
    }
    const unsub = useAuthStore.persist.onFinishHydration(() => {
      setIsHydrated(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!isHydrated) return;

    const inAuthGroup =
      segments[0] === "login" ||
      segments[0] === "verify" ||
      segments[0] === "auth";

    if (!user && !inAuthGroup) {
      // User is not logged in -> Redirect to /login
      router.replace("/login");
    } else if (user && (segments[0] === "login" || segments[0] === "verify")) {
      // User is logged in -> Redirect to storefront
      router.replace("/(tabs)");
    }
  }, [user, segments, isHydrated]);

  if (!isHydrated) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#f65a0a" />
      </View>
    );
  }

  return <>{children}</>;
}

export default function RootLayout() {
  const [showSplash, setShowSplash] = useState(true);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <AuthGuard>
        <View style={styles.container}>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: "#ffffff" },
              animation: "slide_from_right",
            }}
          >
            <Stack.Screen name="login" options={{ headerShown: false }} />
            <Stack.Screen name="verify" options={{ headerShown: false }} />
            <Stack.Screen name="auth/callback" options={{ headerShown: false }} />
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="product/[slug]" options={{ headerShown: false, presentation: "modal" }} />
            <Stack.Screen name="category/[slug]" options={{ headerShown: false }} />
            <Stack.Screen name="search" options={{ headerShown: false }} />
            <Stack.Screen name="checkout" options={{ headerShown: false }} />
            <Stack.Screen name="order-details/[id]" options={{ headerShown: false }} />
            <Stack.Screen name="staff-stock-count" options={{ headerShown: false }} />
            <Stack.Screen name="rider" options={{ headerShown: false }} />
          </Stack>
          <FloatingCartBar />
          <OtaUpdateBanner />
          <ForceUpdateGate />
          {showSplash ? <AnimatedSplash onFinish={() => setShowSplash(false)} /> : null}
        </View>
      </AuthGuard>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    position: "relative",
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: "#FFF7EE",
    alignItems: "center",
    justifyContent: "center",
  },
});
