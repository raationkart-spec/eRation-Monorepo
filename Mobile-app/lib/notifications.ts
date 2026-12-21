import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import Constants from "expo-constants";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { api } from "./api";

const PUSH_TOKEN_STORAGE_KEY = "qc_expo_push_token_v1";
export const ORDERS_CHANNEL_ID = "orders";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function ensureOrderNotificationChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    await Notifications.setNotificationChannelAsync(ORDERS_CHANNEL_ID, {
      name: "Order Updates",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: "#f65a0a",
    });
  } catch {
    // Ignore on unsupported environments
  }
}

/**
 * Requests notification permission (if not already granted) and registers the
 * Expo push token with the QuickCart backend. Intended to be called after
 * the customer's first order rather than at app launch.
 */
export async function registerForPushNotificationsAsync(
  authToken?: string | null
): Promise<string | null> {
  if (!authToken) return null;
  if (!Device.isDevice) return null;

  try {
    await ensureOrderNotificationChannel();

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== "granted") {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== "granted") {
      return null;
    }

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return null;

    const tokenData = await Notifications.getExpoPushTokenAsync({ projectId });
    const expoPushToken = tokenData.data;
    if (!expoPushToken) return null;

    await AsyncStorage.setItem(PUSH_TOKEN_STORAGE_KEY, expoPushToken).catch(() => {});
    const platform = Platform.OS === "ios" ? "ios" : Platform.OS === "web" ? "web" : "android";
    await api.registerDeviceToken(expoPushToken, platform, authToken);

    return expoPushToken;
  } catch {
    return null;
  }
}

export async function unregisterPushToken(authToken?: string | null): Promise<void> {
  try {
    const token = await AsyncStorage.getItem(PUSH_TOKEN_STORAGE_KEY).catch(() => null);
    if (authToken) {
      await api.unregisterDeviceToken(token, authToken);
    }
    await AsyncStorage.removeItem(PUSH_TOKEN_STORAGE_KEY).catch(() => {});
  } catch {
    // Best-effort unregister on logout
  }
}
