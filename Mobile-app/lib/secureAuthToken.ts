import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";

const SECURE_TOKEN_KEY = "qc_auth_token_v1";
const LEGACY_AUTH_STORAGE_KEY = "qc-auth-mobile";

export async function getSecureAuthToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(SECURE_TOKEN_KEY);
  } catch {
    return null;
  }
}

export async function setSecureAuthToken(token: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(SECURE_TOKEN_KEY, token);
  } catch {
    // Ignore secure store write errors on unsupported environments
  }
}

export async function deleteSecureAuthToken(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(SECURE_TOKEN_KEY);
  } catch {
    // Ignore
  }
}

/**
 * One-time migration: moves any legacy `authToken` stored in AsyncStorage
 * (`qc-auth-mobile`) into `expo-secure-store` and removes it from AsyncStorage.
 */
export async function migrateAndLoadAuthToken(): Promise<string | null> {
  try {
    const raw = await AsyncStorage.getItem(LEGACY_AUTH_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { state?: { authToken?: unknown }; version?: number };
      const legacyToken =
        typeof parsed?.state?.authToken === "string" && parsed.state.authToken.length > 0
          ? parsed.state.authToken
          : null;

      if (legacyToken) {
        await setSecureAuthToken(legacyToken);
        delete parsed.state!.authToken;
        await AsyncStorage.setItem(LEGACY_AUTH_STORAGE_KEY, JSON.stringify(parsed));
        return legacyToken;
      }
    }
  } catch {
    // Fall through to reading SecureStore
  }

  return getSecureAuthToken();
}
