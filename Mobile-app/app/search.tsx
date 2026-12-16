import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TextInput,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Platform,
  StatusBar,
} from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowLeft, Search as SearchIcon, X, Mic, Square } from "lucide-react-native";
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from "expo-speech-recognition";

import { ProductCard } from "../components/ProductCard";
import { api } from "../lib/api";
import type { Product } from "../lib/types";

const RECENT_TAGS = ["Milk", "Bananas", "Apples", "Bread", "Eggs", "Chips", "Paneer"];

export default function SearchScreen() {
  const router = useRouter();
  const { autoVoice } = useLocalSearchParams<{ autoVoice?: string }>();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const autoVoiceTriggered = useRef(false);

  const topPadding = Math.max(insets.top, Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12);

  const [loading, setLoading] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [inStockOnly, setInStockOnly] = useState(false);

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
    if (!query.trim()) {
      setProducts([]);
      return;
    }

    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.getProducts({
          search: query.trim(),
          inStock: inStockOnly,
        });
        setProducts(res);
      } catch (e) {
        console.log("Search API error:", e);
      } finally {
        setLoading(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [query, inStockOnly]);

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Top Search Header */}
      <View style={[styles.header, { paddingTop: topPadding + 6 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <ArrowLeft size={20} color="#101b2d" />
        </TouchableOpacity>

        <View style={styles.inputContainer}>
          <SearchIcon size={18} color="#f65a0a" />
          <TextInput
            style={styles.searchInput}
            placeholder={listening ? "Listening..." : "Search milk, eggs, bananas, bread..."}
            placeholderTextColor={listening ? "#f65a0a" : "#748091"}
            autoFocus={autoVoice !== "1"}
            value={query}
            onChangeText={(text) => {
              setQuery(text);
              if (voiceError) setVoiceError("");
            }}
          />
          {query.length > 0 ? (
            <TouchableOpacity onPress={() => setQuery("")} style={styles.clearBtn}>
              <X size={16} color="#748091" />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={handleToggleVoice}
            style={[styles.voiceBtn, listening && styles.voiceBtnActive]}
            accessibilityLabel={listening ? "Stop Voice Search" : "Voice Search"}
            accessibilityRole="button"
          >
            {listening ? (
              <Square size={14} color="#ffffff" fill="#ffffff" />
            ) : (
              <Mic size={18} color="#f65a0a" />
            )}
          </TouchableOpacity>
        </View>
      </View>

      {listening ? (
        <View style={styles.voiceBanner}>
          <Mic size={15} color="#f65a0a" />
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
        >
          <Text style={[styles.filterText, inStockOnly && styles.filterTextActive]}>
            In Stock Only
          </Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="small" color="#ea580c" />
          <Text style={styles.loadingText}>Searching products...</Text>
        </View>
      ) : query.trim().length === 0 ? (
        <View style={styles.recentContainer}>
          <Text style={styles.sectionHeader}>Popular Searches</Text>
          <View style={styles.tagGrid}>
            {RECENT_TAGS.map((tag) => (
              <TouchableOpacity
                key={tag}
                style={styles.tagChip}
                onPress={() => setQuery(tag)}
                activeOpacity={0.8}
              >
                <SearchIcon size={12} color="#ea580c" />
                <Text style={styles.tagText}>{tag}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
          <Text style={styles.resultsHeader}>
            Found {products.length} {products.length === 1 ? "result" : "results"} for "{query}"
          </Text>

          {products.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>No matching products</Text>
              <Text style={styles.emptySubtitle}>
                Try searching for something else like "apples", "milk", or "bread".
              </Text>
            </View>
          ) : (
            <View style={styles.productGrid}>
              {products.map((product) => (
                <View key={product.id} style={styles.gridItem}>
                  <ProductCard product={product} />
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#f8fafc",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#ffffff",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
    gap: 8,
  },
  backBtn: {
    padding: 4,
  },
  inputContainer: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#f1f5f9",
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 40,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    fontWeight: "700",
    color: "#0f172a",
  },
  clearBtn: {
    padding: 4,
  },
  voiceBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: "#fff8f3",
    alignItems: "center",
    justifyContent: "center",
  },
  voiceBtnActive: {
    backgroundColor: "#f65a0a",
  },
  voiceBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#fff4e9",
    borderBottomWidth: 1,
    borderBottomColor: "#fac9ad",
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  voiceBannerText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: "#f65a0a",
  },
  voiceErrorBanner: {
    backgroundColor: "#fef2f2",
    borderBottomWidth: 1,
    borderBottomColor: "#fecaca",
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  voiceErrorText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#dc2626",
  },
  filterRow: {
    flexDirection: "row",
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: "#ffffff",
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: "#f1f5f9",
  },
  filterChipActive: {
    backgroundColor: "#fff7ed",
    borderWidth: 1,
    borderColor: "#ea580c",
  },
  filterText: {
    fontSize: 11,
    fontWeight: "800",
    color: "#64748b",
  },
  filterTextActive: {
    color: "#ea580c",
  },
  loadingBox: {
    padding: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingText: {
    marginTop: 8,
    fontSize: 12,
    color: "#94a3b8",
    fontWeight: "600",
  },
  recentContainer: {
    padding: 16,
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: "800",
    color: "#94a3b8",
    textTransform: "uppercase",
    marginBottom: 12,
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
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  tagText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#334155",
  },
  scrollContent: {
    padding: 12,
    paddingBottom: 40,
  },
  resultsHeader: {
    fontSize: 13,
    fontWeight: "800",
    color: "#64748b",
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  emptyState: {
    padding: 30,
    alignItems: "center",
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "900",
    color: "#0f172a",
  },
  emptySubtitle: {
    fontSize: 12,
    color: "#64748b",
    textAlign: "center",
    marginTop: 4,
  },
  productGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginHorizontal: -4,
  },
  gridItem: {
    width: "50%",
  },
});
