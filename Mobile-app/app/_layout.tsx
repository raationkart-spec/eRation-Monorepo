import "react-native-url-polyfill/auto";
import React, { useEffect, useState } from "react";
import { View, StyleSheet, ActivityIndicator } from "react-native";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import * as Notifications from "expo-notifications";
import { useAuthStore } from "../store/useAuthStore";
import { useShopStore } from "../store/useShopStore";
import { FloatingCartBar } from "../components/FloatingCartBar";
import { OtaUpdateBanner } from "../components/OtaUpdateBanner";
import { AnimatedSplash } from "../components/AnimatedSplash";
import { ForceUpdateGate } from "../components/ForceUpdateGate";
import { initMobileSentry, Sentry } from "../lib/sentry";
import { ensureOrderNotificationChannel } from "../lib/notifications";

initMobileSentry();

function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const segments = useSegments();
  const user = useAuthStore((s) => s.user);
  const authTokenHydrated = useAuthStore((s) => s.authTokenHydrated);
  const [isHydrated, setIsHydrated] = useState(false);

  useEffect(() => {
    void useAuthStore.getState().hydrateAuthToken();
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
    if (!isHydrated || !authTokenHydrated) return;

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
  }, [user, segments, isHydrated, authTokenHydrated]);

  if (!isHydrated || !authTokenHydrated) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#f65a0a" />
      </View>
    );
  }

  return <>{children}</>;
}

function RootLayout() {
  const router = useRouter();
  const [showSplash, setShowSplash] = useState(true);
  const lastNotificationResponse = Notifications.useLastNotificationResponse();
  const authToken = useAuthStore((s) => s.authToken);

  // Keep saved addresses in sync with the account whenever a session token is available.
  useEffect(() => {
    if (authToken) void useShopStore.getState().syncAddresses();
  }, [authToken]);

  useEffect(() => {
    void ensureOrderNotificationChannel();
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as
        | { orderId?: string; url?: string }
        | undefined;
      const target =
        typeof data?.url === "string" && data.url.startsWith("/")
          ? data.url
          : data?.orderId
            ? `/order-details/${data.orderId}`
            : null;
      if (target) {
        router.push(target as any);
      }
    });
    return () => sub.remove();
  }, [router]);

  useEffect(() => {
    if (!lastNotificationResponse) return;
    const data = lastNotificationResponse.notification.request.content.data as
      | { orderId?: string; url?: string }
      | undefined;
    const target =
      typeof data?.url === "string" && data.url.startsWith("/")
        ? data.url
        : data?.orderId
          ? `/order-details/${data.orderId}`
          : null;
    if (target) {
      router.push(target as any);
    }
  }, [lastNotificationResponse, router]);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <ForceUpdateGate>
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
            <Stack.Screen name="lists" options={{ headerShown: false }} />
          </Stack>
          <FloatingCartBar />
          <OtaUpdateBanner />
          {showSplash ? <AnimatedSplash onFinish={() => setShowSplash(false)} /> : null}
        </View>
        </AuthGuard>
      </ForceUpdateGate>
    </SafeAreaProvider>
  );
}

export default Sentry.wrap(RootLayout);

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
