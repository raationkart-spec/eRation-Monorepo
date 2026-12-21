import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TextInput,
  TouchableOpacity,
  FlatList,
  ScrollView,
  Platform,
  StatusBar,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowLeft, Search as SearchIcon, X, Mic, Square, Clock } from "lucide-react-native";
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from "expo-speech-recognition";

import { ProductCard, PRODUCT_CARD_HEIGHT } from "../components/ProductCard";
import { ProductGridSkeleton } from "../components/Skeleton";
import { api } from "../lib/api";
import { SEMART_COLORS, SPACING, RADII, TABULAR_NUMS } from "../lib/theme";
import type { Product } from "../lib/types";

const RECENT_STORAGE_KEY = "qc-recent-searches";
const MAX_RECENT = 8;
const POPULAR_TAGS = ["Milk", "Atta", "Tea", "Eggs", "Bread", "Dal", "Chips", "Paneer"];

export default function SearchScreen() {
  const router = useRouter();
  const { autoVoice } = useLocalSearchParams<{ autoVoice?: string }>();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const autoVoiceTriggered = useRef(false);

  const topPadding = Math.max(
    insets.top,
    Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12
  );

  const [loading, setLoading] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  useEffect(() => {
    AsyncStorage.getItem(RECENT_STORAGE_KEY)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setRecentSearches(parsed.filter((x) => typeof x === "string"));
        }
      })
      .catch(() => {});
  }, []);

  const saveRecentSearch = useCallback((term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((t) => t.toLowerCase() !== clean.toLowerCase())].slice(
        0,
        MAX_RECENT
      );
      AsyncStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
    AsyncStorage.removeItem(RECENT_STORAGE_KEY).catch(() => {});
  }, []);

  useSpeechRecognitionEvent("start", () => {
    setListening(true);
    setVoiceError("");
  });

  useSpeechRecognitionEvent("end", () => {
    setListening(false);
  });

  useSpeechRecognitionEvent("result", (event) => {
    const transcript = event.results?.[0]?.transcript?.trim();
    if (transcript) {
      setQuery(transcript);
    }
  });

  useSpeechRecognitionEvent("error", (event) => {
    setListening(false);
    if (event.error !== "aborted" && event.error !== "no-speech") {
      setVoiceError(event.message || "Couldn't hear you clearly. Try again.");
    } else if (event.error === "no-speech") {
      setVoiceError("Didn't catch anything. Tap the mic and speak.");
    }
  });

  const handleToggleVoice = useCallback(async () => {
    if (listening) {
      ExpoSpeechRecognitionModule.stop();
      setListening(false);
      return;
    }

    try {
      setVoiceError("");
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) {
        setVoiceError("Microphone permission is needed for voice search.");
        return;
      }

      ExpoSpeechRecognitionModule.start({
        lang: "en-IN",
        interimResults: true,
        maxAlternatives: 1,
        continuous: false,
      });
    } catch {
      setListening(false);
      setVoiceError("Voice search is unavailable on this device.");
    }
  }, [listening]);

  useEffect(() => {
    if (autoVoice === "1" && !autoVoiceTriggered.current) {
      autoVoiceTriggered.current = true;
      handleToggleVoice();
    }
  }, [autoVoice, handleToggleVoice]);

  useEffect(() => {
    return () => {
      try {
        ExpoSpeechRecognitionModule.abort();
      } catch {
        // ignore cleanup errors if not active
      }
    };
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setProducts([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await api.getProducts({
          search: trimmed,
          inStock: inStockOnly,
        });
        setProducts(res);
        if (res.length > 0) {
          saveRecentSearch(trimmed);
        }
      } catch (e) {
        console.log("Search API error:", e);
      } finally {
        setLoading(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [query, inStockOnly, saveRecentSearch]);

  const renderProduct = useCallback(
    ({ item }: { item: Product }) => (
      <View style={styles.gridItem}>
        <ProductCard product={item} />
      </View>
    ),
    []
  );

  const getItemLayout = useCallback(
    (_: ArrayLike<Product> | null | undefined, index: number) => {
      const row = Math.floor(index / 2);
      return {
        length: PRODUCT_CARD_HEIGHT,
        offset: PRODUCT_CARD_HEIGHT * row,
        index,
      };
    },
    []
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Top Search Header */}
      <View style={[styles.header, { paddingTop: topPadding + 6 }]}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <ArrowLeft size={20} color={SEMART_COLORS.navy} />
        </TouchableOpacity>

        <View style={styles.inputContainer}>
          <SearchIcon size={18} color={SEMART_COLORS.orange} />
          <TextInput
            style={styles.searchInput}
            placeholder={listening ? "Listening..." : "Search milk, atta, tea, dal..."}
            placeholderTextColor={listening ? SEMART_COLORS.orange : SEMART_COLORS.muted}
            autoFocus={autoVoice !== "1"}
            returnKeyType="search"
            value={query}
            onChangeText={(text) => {
              setQuery(text);
              if (voiceError) setVoiceError("");
            }}
            onSubmitEditing={() => saveRecentSearch(query)}
            accessibilityLabel="Search products"
          />
          {query.length > 0 ? (
            <TouchableOpacity
              onPress={() => setQuery("")}
              style={styles.clearBtn}
              accessibilityRole="button"
              accessibilityLabel="Clear search query"
            >
              <X size={16} color={SEMART_COLORS.muted} />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={handleToggleVoice}
            style={[styles.voiceBtn, listening && styles.voiceBtnActive]}
            accessibilityLabel={listening ? "Stop Voice Search" : "Voice Search"}
            accessibilityRole="button"
          >
            {listening ? (
              <Square size={14} color={SEMART_COLORS.white} fill={SEMART_COLORS.white} />
            ) : (
              <Mic size={18} color={SEMART_COLORS.orange} />
            )}
          </TouchableOpacity>
        </View>
      </View>

      {listening ? (
        <View style={styles.voiceBanner}>
          <Mic size={15} color={SEMART_COLORS.orange} />
          <Text style={styles.voiceBannerText}>
            Listening… say a product like "Amul milk" or "Tata tea"
          </Text>
        </View>
      ) : voiceError ? (
        <View style={styles.voiceErrorBanner}>
          <Text style={styles.voiceErrorText}>{voiceError}</Text>
        </View>
      ) : null}

      {/* Filter Row */}
      <View style={styles.filterRow}>
        <TouchableOpacity
          style={[styles.filterChip, inStockOnly && styles.filterChipActive]}
          onPress={() => setInStockOnly(!inStockOnly)}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityState={{ selected: inStockOnly }}
          accessibilityLabel="Filter by in stock only"
        >
          <Text style={[styles.filterText, inStockOnly && styles.filterTextActive]}>
            In Stock Only
          </Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
          <ProductGridSkeleton count={6} />
        </ScrollView>
      ) : query.trim().length === 0 ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.recentContainer}
        >
          {recentSearches.length > 0 ? (
            <View style={styles.sectionBlock}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionHeader}>Recent Searches</Text>
                <TouchableOpacity
                  onPress={clearRecentSearches}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel="Clear recent searches"
                >
                  <Text style={styles.clearRecentText}>Clear</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.tagGrid}>
                {recentSearches.map((tag) => (
                  <TouchableOpacity
                    key={`recent-${tag}`}
                    style={styles.tagChip}
                    onPress={() => setQuery(tag)}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel={`Search ${tag}`}
                  >
                    <Clock size={12} color={SEMART_COLORS.muted} />
                    <Text style={styles.tagText}>{tag}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ) : null}

          <View style={styles.sectionBlock}>
            <Text style={styles.sectionHeader}>Popular Searches</Text>
            <View style={styles.tagGrid}>
              {POPULAR_TAGS.map((tag) => (
                <TouchableOpacity
                  key={tag}
                  style={styles.tagChip}
                  onPress={() => setQuery(tag)}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel={`Search ${tag}`}
                >
                  <SearchIcon size={12} color={SEMART_COLORS.orange} />
                  <Text style={styles.tagText}>{tag}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </ScrollView>
      ) : products.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyEmoji}>🔍</Text>
          <Text style={styles.emptyTitle}>"{query.trim()}" nahi mila</Text>
          <Text style={styles.emptySubtitle}>
            Spelling check karo ya neeche se popular items try karo:
          </Text>
          <View style={styles.suggestionGrid}>
            {POPULAR_TAGS.slice(0, 5).map((tag) => (
              <TouchableOpacity
                key={`sug-${tag}`}
                style={styles.tagChip}
                onPress={() => setQuery(tag)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={`Try searching ${tag}`}
              >
                <SearchIcon size={12} color={SEMART_COLORS.orange} />
                <Text style={styles.tagText}>{tag}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      ) : (
        <FlatList
          data={products}
          keyExtractor={(item) => item.id}
          renderItem={renderProduct}
          numColumns={2}
          getItemLayout={getItemLayout}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={5}
          removeClippedSubviews
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          ListHeaderComponent={
            <Text style={styles.resultsHeader}>
              Found {products.length} {products.length === 1 ? "result" : "results"} for "{query.trim()}"
            </Text>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SEMART_COLORS.surface,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SEMART_COLORS.white,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: SEMART_COLORS.line,
    gap: 8,
  },
  backBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  inputContainer: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SEMART_COLORS.searchBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    borderRadius: RADII.md,
    paddingLeft: 12,
    paddingRight: 4,
    height: 44,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: "700",
    color: SEMART_COLORS.navy,
  },
  clearBtn: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  voiceBtn: {
    width: 36,
    height: 36,
    borderRadius: RADII.sm + 1,
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    alignItems: "center",
    justifyContent: "center",
  },
  voiceBtnActive: {
    backgroundColor: SEMART_COLORS.orange,
  },
  voiceBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: SEMART_COLORS.cream,
    borderBottomWidth: 1,
    borderBottomColor: SEMART_COLORS.orangeSoftBorder,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 10,
  },
  voiceBannerText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: SEMART_COLORS.orange,
  },
  voiceErrorBanner: {
    backgroundColor: SEMART_COLORS.redBg,
    borderBottomWidth: 1,
    borderBottomColor: SEMART_COLORS.redBorder,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 8,
  },
  voiceErrorText: {
    fontSize: 12,
    fontWeight: "600",
    color: SEMART_COLORS.red,
  },
  filterRow: {
    flexDirection: "row",
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    backgroundColor: SEMART_COLORS.white,
    borderBottomWidth: 1,
    borderBottomColor: SEMART_COLORS.borderLight,
  },
  filterChip: {
    paddingHorizontal: 14,
    minHeight: 34,
    justifyContent: "center",
    borderRadius: RADII.pill,
    backgroundColor: SEMART_COLORS.borderLight,
  },
  filterChipActive: {
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orange,
  },
  filterText: {
    fontSize: 11.5,
    fontWeight: "800",
    color: SEMART_COLORS.muted,
  },
  filterTextActive: {
    color: SEMART_COLORS.orange,
  },
  recentContainer: {
    padding: SPACING.lg,
    gap: SPACING.xl,
  },
  sectionBlock: {
    gap: SPACING.md,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sectionHeader: {
    fontSize: 15,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  clearRecentText: {
    fontSize: 12,
    fontWeight: "800",
    color: SEMART_COLORS.orange,
  },
  tagGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  tagChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: SEMART_COLORS.white,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    paddingHorizontal: 12,
    minHeight: 38,
    borderRadius: RADII.pill,
  },
  tagText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: SEMART_COLORS.navy,
  },
  scrollContent: {
    padding: SPACING.md,
    paddingBottom: 90,
  },
  resultsHeader: {
    ...TABULAR_NUMS,
    fontSize: 12.5,
    fontWeight: "700",
    color: SEMART_COLORS.muted,
    marginBottom: SPACING.sm,
    paddingHorizontal: SPACING.xs,
  },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: SPACING.xxl,
  },
  emptyEmoji: {
    fontSize: 42,
    marginBottom: SPACING.sm,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
    textAlign: "center",
  },
  emptySubtitle: {
    fontSize: 13,
    color: SEMART_COLORS.muted,
    textAlign: "center",
    marginTop: 6,
    marginBottom: SPACING.lg,
  },
  suggestionGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 8,
  },
  gridItem: {
    width: "50%",
  },
});
