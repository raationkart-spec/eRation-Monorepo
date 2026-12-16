import React, { useState, useEffect, useRef, useCallback, memo } from "react";
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Dimensions,
  Platform,
  StatusBar,
  KeyboardAvoidingView,
  ScrollView,
  Keyboard,
  Animated,
  Easing,
} from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Mail, ArrowRight, Zap, ShieldCheck, Coins } from "lucide-react-native";
import Svg, { Path } from "react-native-svg";
import * as WebBrowser from "expo-web-browser";
import { GoogleSignin, statusCodes } from "@react-native-google-signin/google-signin";
import { initializeAsync, verifyUserAsync } from "expo-truecaller";
import { api } from "../lib/api";
import { useAuthStore } from "../store/useAuthStore";

WebBrowser.maybeCompleteAuthSession();

const { height: SCREEN_HEIGHT } = Dimensions.get("window");

const HERO_IMAGE_URI =
  "https://images.unsplash.com/photo-1542838132-92c53300491e?w=800&auto=format&fit=crop&q=70";

const GOOGLE_WEB_CLIENT_ID =
  "148639493611-8ufhbmietb8higbfk0cgge6jijmn7j4o.apps.googleusercontent.com";

let googleConfigured = false;
function ensureGoogleConfigured() {
  if (googleConfigured) return;
  try {
    GoogleSignin.configure({
      webClientId: GOOGLE_WEB_CLIENT_ID,
      offlineAccess: false,
    });
    googleConfigured = true;
  } catch (e) {
    console.log("GoogleSignin module configure error:", e);
  }
}

const TruecallerIcon = memo(function TruecallerIcon() {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24" fill="#ffffff">
      <Path d="M20.01 15.38c-1.23 0-2.42-.2-3.53-.56a.977.977 0 00-1.01.24l-2.2 2.2a15.053 15.053 0 01-6.59-6.59l2.2-2.21a.96.96 0 00.25-1.01A11.36 11.36 0 018.57 3.9c0-.55-.45-1-1-1H3.99c-.55 0-1 .45-1 1 0 9.39 7.63 17.02 17.02 17.02.55 0 1-.45 1-1v-3.54c0-.55-.45-1-1-1z" />
    </Svg>
  );
});

const GoogleIcon = memo(function GoogleIcon() {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24">
      <Path
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
        fill="#4285F4"
      />
      <Path
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        fill="#34A853"
      />
      <Path
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
        fill="#FBBC05"
      />
      <Path
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        fill="#EA4335"
      />
    </Svg>
  );
});

const LoginHero = memo(function LoginHero({ topPadding }: { topPadding: number }) {
  return (
    <View style={styles.heroSection}>
      <Image
        source={{ uri: HERO_IMAGE_URI }}
        style={styles.heroBg}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={250}
      />
      <View style={styles.heroOverlay} />
      <View style={[styles.brandHeader, { paddingTop: topPadding + 12 }]}>
        <View style={styles.badgePill}>
          <Zap size={11} color="#ffffff" fill="#ffffff" />
          <Text style={styles.badgeText}>DELIVERED ALL ACROSS SILIGURI</Text>
        </View>
        <Text style={styles.brandTitle}>Semart</Text>
      </View>
    </View>
  );
});

export default function LoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scrollViewRef = useRef<ScrollView>(null);
  const loginWithBackend = useAuthStore((s) => s.loginWithBackend);

  const [showEmailInput, setShowEmailInput] = useState(false);
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [truecallerLoading, setTruecallerLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Smooth native-driver entrance & mode transition animations
  const cardOpacity = useRef(new Animated.Value(0)).current;
  const cardTranslateY = useRef(new Animated.Value(12)).current;
  const modeOpacity = useRef(new Animated.Value(1)).current;
  const keyboardSpacer = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const showSub = Keyboard.addListener(showEvent, (e) => {
      const targetHeight = Math.max(0, (e.endCoordinates?.height || 260) - insets.bottom + 16);
      Animated.timing(keyboardSpacer, {
        toValue: targetHeight,
        duration: 180,
        useNativeDriver: false,
      }).start(() => {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      });
    });

    const hideSub = Keyboard.addListener(hideEvent, () => {
      Animated.timing(keyboardSpacer, {
        toValue: 0,
        duration: 160,
        useNativeDriver: false,
      }).start();
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [insets.bottom, keyboardSpacer]);

  useEffect(() => {
    // Configure Google Sign-In after the first frame paints so mount is instant
    const frameId = requestAnimationFrame(() => {
      ensureGoogleConfigured();
    });

    Animated.parallel([
      Animated.timing(cardOpacity, {
        toValue: 1,
        duration: 300,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(cardTranslateY, {
        toValue: 0,
        duration: 320,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();

    return () => cancelAnimationFrame(frameId);
  }, [cardOpacity, cardTranslateY]);

  const switchLoginMode = useCallback(
    (nextShowEmail: boolean) => {
      modeOpacity.setValue(0);
      setShowEmailInput(nextShowEmail);
      setErrorMsg("");
      if (!nextShowEmail) {
        Keyboard.dismiss();
      }
      Animated.timing(modeOpacity, {
        toValue: 1,
        duration: 200,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start();
    },
    [modeOpacity]
  );

  const handleGoogleSignIn = useCallback(async () => {
    try {
      setGoogleLoading(true);
      setErrorMsg("");
      ensureGoogleConfigured();

      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      try {
        await GoogleSignin.signOut();
      } catch {
        // Ignore if no active Google session exists
      }
      const signInResult = await GoogleSignin.signIn();
      const idToken =
        signInResult.data?.idToken || (signInResult as any).idToken;

      if (!idToken) {
        throw new Error("Could not retrieve Google ID token.");
      }

      const res = await api.googleNativeLogin(idToken);

      if (res.success && res.user) {
        loginWithBackend(res.user, res.token);
        if (res.user.email || res.user.phone) {
          api
            .getTokenBalance(res.user.email, res.user.phone)
            .then((tb) => {
              if (typeof tb === "number") useAuthStore.getState().setTokenBalance(tb);
            })
            .catch(() => {});
        }
        router.replace("/(tabs)");
      } else {
        setErrorMsg(res.error || "Failed to sign in with Google.");
      }
    } catch (e: any) {
      if (e.code === statusCodes.SIGN_IN_CANCELLED) {
        // User cancelled account picker
      } else if (e.code === statusCodes.IN_PROGRESS) {
        // Operation already in progress
      } else if (e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        setErrorMsg(
          "Google Play Services is not available. Please use Truecaller or Email OTP."
        );
      } else if (
        e.code === "10" ||
        e.code === 10 ||
        e.message?.includes("DEVELOPER_ERROR")
      ) {
        setErrorMsg(
          "Google Sign-In is not configured for this build (SHA-1 mismatch). Please use Email OTP."
        );
      } else {
        console.error("Google sign-in error:", e);
        setErrorMsg(e.message || "Failed to sign in with Google.");
      }
    } finally {
      setGoogleLoading(false);
    }
  }, [loginWithBackend, router]);

  const handleTruecallerSignIn = useCallback(async () => {
    try {
      setTruecallerLoading(true);
      setErrorMsg("");

      if (Platform.OS !== "android") {
        setErrorMsg("Truecaller 1-tap login is supported on Android devices.");
        return;
      }

      const initRes = await initializeAsync({
        consentMode: "bottomsheet",
        heading: "logInTo",
        theme: "light",
        ctaTextPrefix: "continue",
        buttonShape: "rounded",
        footerType: "anotherMethod",
      });

      if (!initRes?.isUsable) {
        setErrorMsg("Truecaller app is not installed or active on this device.");
        return;
      }

      const result = await verifyUserAsync();
      const { authorizationCode, codeVerifier } = result;

      if (!authorizationCode || !codeVerifier) {
        throw new Error("Could not retrieve Truecaller authorization code.");
      }

      const res = await api.truecallerLogin(authorizationCode, codeVerifier);

      if (res.success && res.user) {
        loginWithBackend(res.user, res.token);
        if (res.user.email || res.user.phone) {
          api
            .getTokenBalance(res.user.email, res.user.phone)
            .then((tb) => {
              if (typeof tb === "number") useAuthStore.getState().setTokenBalance(tb);
            })
            .catch(() => {});
        }
        router.replace("/(tabs)");
      } else {
        setErrorMsg(res.error || "Failed to sign in with Truecaller.");
      }
    } catch (e: any) {
      console.log("Truecaller login error:", e);
      if (e.code === "USER_CANCELLED" || e.message?.toLowerCase().includes("cancel")) {
        // User dismissed sheet
      } else if (
        e.code === "ERR_UNKNOWN_ERROR" ||
        e.code === "ERR_MISSING_CLIENT_ID" ||
        e.message?.toLowerCase().includes("unknown truecaller error") ||
        e.message?.toLowerCase().includes("partner")
      ) {
        setErrorMsg(
          `Truecaller is undergoing review or unverified for this build (${e.code || e.message || "ERR"}). Please use Google Sign-In or Email OTP.`
        );
      } else {
        setErrorMsg(e.message || "Truecaller verification failed.");
      }
    } finally {
      setTruecallerLoading(false);
    }
  }, [loginWithBackend, router]);

  const isValidEmail = /^\S+@\S+\.\S+$/.test(email.trim());

  const handleSendOtp = useCallback(async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(cleanEmail) || loading) return;

    setErrorMsg("");
    setLoading(true);

    const res = await api.sendOtp(cleanEmail);
    setLoading(false);

    if (res.success) {
      router.push({ pathname: "/verify", params: { email: cleanEmail } });
    } else {
      setErrorMsg(res.error || "Failed to send OTP email.");
    }
  }, [email, loading, router]);

  const topPadding = Math.max(
    insets.top,
    Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12
  );

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        ref={scrollViewRef}
        contentContainerStyle={[
          styles.scrollContainer,
          { paddingBottom: Math.max(insets.bottom, 12) },
        ]}
        bounces={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <LoginHero topPadding={topPadding} />

        {/* Bottom Sheet Card */}
        <Animated.View
          style={[
            styles.bottomCard,
            showEmailInput && styles.bottomCardTight,
            {
              opacity: cardOpacity,
              transform: [{ translateY: cardTranslateY }],
            },
          ]}
        >
          <View style={styles.contentBox}>
            <View style={styles.mainContent}>
              <View style={styles.textGroup}>
                <Text style={styles.mainTitle}>
                  Groceries delivered{"\n"}
                  <Text style={styles.orangeTitle}>across Siliguri.</Text>
                </Text>

                {!showEmailInput ? (
                  <Text style={styles.subText}>
                    Freshness delivered right to your doorstep in Siliguri. Sign in to start
                    shopping.
                  </Text>
                ) : (
                  <Text style={styles.subText}>
                    Enter your email to receive a quick 6-digit verification code.
                  </Text>
                )}
              </View>

              {/* CTA Section */}
              <Animated.View style={[styles.actionContainer, { opacity: modeOpacity }]}>
              {!showEmailInput ? (
                <View style={styles.btnStack}>
                  {/* 1-Tap Truecaller Login */}
                  <TouchableOpacity
                    style={styles.truecallerBtn}
                    onPress={handleTruecallerSignIn}
                    disabled={truecallerLoading || googleLoading}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                  >
                    {truecallerLoading ? (
                      <ActivityIndicator color="#ffffff" size="small" />
                    ) : (
                      <>
                        <TruecallerIcon />
                        <Text style={styles.truecallerBtnText}>
                          1-Tap Login with Truecaller
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.googleBtn}
                    onPress={handleGoogleSignIn}
                    disabled={googleLoading || truecallerLoading}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                  >
                    {googleLoading ? (
                      <ActivityIndicator color="#0f172a" size="small" />
                    ) : (
                      <>
                        <GoogleIcon />
                        <Text style={styles.googleBtnText}>Continue with Google</Text>
                      </>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.mainOrangeBtn}
                    onPress={() => switchLoginMode(true)}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                  >
                    <Mail size={18} color="#ffffff" />
                    <Text style={styles.mainBtnText}>Login using Email</Text>
                  </TouchableOpacity>

                  {errorMsg ? (
                    <Text style={[styles.errorText, { textAlign: "center", marginTop: 6 }]}>
                      {errorMsg}
                    </Text>
                  ) : null}
                </View>
              ) : (
                <View style={styles.emailInputWrapper}>
                  <View style={styles.inputPill}>
                    <Mail size={16} color="#f97316" style={{ marginRight: 8 }} />
                    <TextInput
                      style={styles.textInput}
                      placeholder="Enter your email address"
                      placeholderTextColor="#94a3b8"
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoFocus
                      value={email}
                      onChangeText={(text) => {
                        setEmail(text);
                        if (errorMsg) setErrorMsg("");
                      }}
                      onFocus={() => {
                        requestAnimationFrame(() => {
                          scrollViewRef.current?.scrollToEnd({ animated: true });
                        });
                      }}
                      onSubmitEditing={handleSendOtp}
                      returnKeyType="done"
                    />
                  </View>

                  {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

                  <TouchableOpacity
                    style={[
                      styles.mainOrangeBtn,
                      (!isValidEmail || loading) && styles.disabledBtn,
                    ]}
                    onPress={handleSendOtp}
                    disabled={!isValidEmail || loading}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                  >
                    {loading ? (
                      <ActivityIndicator color="#ffffff" size="small" />
                    ) : (
                      <>
                        <Text style={styles.mainBtnText}>Get OTP Code</Text>
                        <ArrowRight size={16} color="#ffffff" />
                      </>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => switchLoginMode(false)}
                    style={{ alignSelf: "center", paddingVertical: 8 }}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                  >
                    <Text style={{ color: "#94a3b8", fontSize: 12, fontWeight: "700" }}>
                      ← Other sign in options
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </Animated.View>

            {!showEmailInput ? (
              <View style={styles.trustStrip}>
                <View style={styles.trustCard}>
                  <Zap size={16} color="#f97316" />
                  <Text style={styles.trustTitle}>10-Min</Text>
                  <Text style={styles.trustSub}>Siliguri Delivery</Text>
                </View>
                <View style={styles.trustCard}>
                  <ShieldCheck size={16} color="#22c55e" />
                  <Text style={styles.trustTitle}>Pay COD</Text>
                  <Text style={styles.trustSub}>Cash / UPI at Door</Text>
                </View>
                <View style={styles.trustCard}>
                  <Coins size={16} color="#fbbf24" />
                  <Text style={styles.trustTitle}>QuickCoins</Text>
                  <Text style={styles.trustSub}>Earn Every Order</Text>
                </View>
              </View>
            ) : null}
            </View>

            <Text style={styles.termsText}>
              By continuing, you agree to our{" "}
              <Text
                style={[
                  styles.termsText,
                  { color: "#f97316", textDecorationLine: "underline" },
                ]}
                onPress={() =>
                  WebBrowser.openBrowserAsync("https://quickcart-nu-nine.vercel.app/terms")
                }
              >
                Terms of Service
              </Text>{" "}
              &{" "}
              <Text
                style={[
                  styles.termsText,
                  { color: "#f97316", textDecorationLine: "underline" },
                ]}
                onPress={() =>
                  WebBrowser.openBrowserAsync("https://quickcart-nu-nine.vercel.app/privacy")
                }
              >
                Privacy Policy
              </Text>
              .
            </Text>
          </View>
        </Animated.View>
        <Animated.View style={{ height: keyboardSpacer }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#090d16",
  },
  scrollContainer: {
    flexGrow: 1,
    minHeight: "100%",
    backgroundColor: "#090d16",
    justifyContent: "space-between",
  },
  heroSection: {
    height: Math.max(290, Math.round(SCREEN_HEIGHT * 0.45)),
    width: "100%",
    position: "relative",
    backgroundColor: "#090d16",
    overflow: "hidden",
    justifyContent: "center",
  },
  heroBg: {
    ...StyleSheet.absoluteFillObject,
  },
  heroOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(2, 6, 23, 0.45)",
  },
  brandHeader: {
    alignItems: "center",
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  badgePill: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.2)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.25)",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 16,
    gap: 5,
  },
  badgeText: {
    color: "#ffffff",
    fontSize: 9,
    fontWeight: "900",
    letterSpacing: 0.8,
  },
  brandTitle: {
    fontSize: 28,
    fontWeight: "900",
    color: "#ffffff",
    marginTop: 4,
    letterSpacing: -0.5,
    textShadowColor: "rgba(0, 0, 0, 0.5)",
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 6,
  },
  bottomCard: {
    flex: 1,
    marginTop: -24,
    backgroundColor: "#0f172a",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 255, 255, 0.12)",
    paddingHorizontal: 22,
    paddingTop: 28,
    paddingBottom: 16,
  },
  bottomCardTight: {
    paddingTop: 22,
    paddingBottom: 14,
  },
  contentBox: {
    flex: 1,
    justifyContent: "space-between",
  },
  mainContent: {
    gap: 24,
  },
  textGroup: {
    alignItems: "center",
  },
  mainTitle: {
    fontSize: 25,
    fontWeight: "900",
    color: "#ffffff",
    lineHeight: 30,
    textAlign: "center",
  },
  orangeTitle: {
    color: "#f97316",
    fontWeight: "900",
  },
  subText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#94a3b8",
    textAlign: "center",
    marginTop: 8,
    paddingHorizontal: 12,
    lineHeight: 18,
  },
  actionContainer: {
    width: "100%",
  },
  btnStack: {
    width: "100%",
    gap: 12,
  },
  truecallerBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#0087FF",
    height: 48,
    borderRadius: 24,
    gap: 8,
    shadowColor: "#0087FF",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 3,
  },
  truecallerBtnText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "800",
  },
  googleBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#ffffff",
    height: 48,
    borderRadius: 24,
    gap: 8,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.2)",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 3,
    elevation: 2,
  },
  googleBtnText: {
    color: "#0f172a",
    fontSize: 14,
    fontWeight: "800",
  },
  mainOrangeBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f97316",
    height: 48,
    borderRadius: 24,
    gap: 8,
    shadowColor: "#f97316",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 5,
    elevation: 3,
  },
  disabledBtn: {
    opacity: 0.5,
  },
  mainBtnText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "900",
  },
  emailInputWrapper: {
    gap: 12,
  },
  inputPill: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1e293b",
    borderWidth: 1.5,
    borderColor: "#f97316",
    borderRadius: 24,
    paddingHorizontal: 16,
    height: 48,
  },
  textInput: {
    flex: 1,
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "700",
  },
  errorText: {
    color: "#f87171",
    fontSize: 11,
    fontWeight: "700",
    textAlign: "center",
  },
  trustStrip: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  trustCard: {
    flex: 1,
    alignItems: "center",
    backgroundColor: "rgba(30, 41, 59, 0.7)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.08)",
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 6,
    gap: 3,
  },
  trustTitle: {
    color: "#ffffff",
    fontSize: 11,
    fontWeight: "800",
    marginTop: 2,
  },
  trustSub: {
    color: "#94a3b8",
    fontSize: 9,
    fontWeight: "600",
    textAlign: "center",
  },
  termsText: {
    fontSize: 10,
    color: "#64748b",
    textAlign: "center",
    lineHeight: 14,
  },
});
