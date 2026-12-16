import React, { useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Image,
  Vibration,
  Linking,
  SafeAreaView,
} from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import { X, Flashlight, ArrowRight, ShoppingBag, AlertTriangle, RefreshCw } from "lucide-react-native";
import { api } from "../lib/api";
import { useCartStore } from "../store/useCartStore";
import { useAuthStore } from "../store/useAuthStore";
import type { Product } from "../lib/types";

export default function BarcodeScannerScreen() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const authToken = useAuthStore((s) => s.authToken);
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [resolvedProduct, setResolvedProduct] = useState<Product | null>(null);
  const [notFoundCode, setNotFoundCode] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);

  const addToCart = useCartStore((s) => s.add);

  // Authentication check: barcode lookup requires signed-in session
  if (!user) {
    return (
      <SafeAreaView style={styles.centerContainer}>
        <AlertTriangle size={48} color="#ea580c" />
        <Text style={styles.titleText}>Sign In Required</Text>
        <Text style={styles.subtitleText}>
          QuickCart barcode scanner requires an active customer account. Please sign in to scan products and view live pricing.
        </Text>
        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={() => router.push("/(tabs)/profile")}
        >
          <Text style={styles.primaryBtnText}>Sign In / Register</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.backLink} onPress={() => router.back()}>
          <Text style={styles.backLinkText}>Go Back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  // Permission checks
  if (!permission) {
    return (
      <SafeAreaView style={styles.centerContainer}>
        <ActivityIndicator size="large" color="#ea580c" />
        <Text style={styles.infoText}>Requesting camera permission...</Text>
      </SafeAreaView>
    );
  }

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.centerContainer}>
        <AlertTriangle size={48} color="#ea580c" />
        <Text style={styles.titleText}>Camera Access Required</Text>
        <Text style={styles.subtitleText}>
          QuickCart needs camera access to scan physical product barcodes.
        </Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={requestPermission}>
          <Text style={styles.primaryBtnText}>Grant Permission</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.secondaryBtn}
          onPress={() => Linking.openSettings()}
        >
          <Text style={styles.secondaryBtnText}>Open App Settings</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.backLink} onPress={() => router.back()}>
          <Text style={styles.backLinkText}>Go Back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const handleBarcodeScanned = async ({ data, type }: { data: string; type: string }) => {
    if (scanned || resolving) return;
    setScanned(true);
    setResolving(true);
    Vibration.vibrate(100);

    try {
      const product = await api.getProductByBarcode(data, authToken);
      if (product) {
        setResolvedProduct(product);
        setIsOffline(false);
      } else {
        setNotFoundCode(data);
        setIsOffline(false);
      }
    } catch (e) {
      console.warn("Barcode resolution error:", e);
      setNotFoundCode(data);
      setIsOffline(true);
    } finally {
      setResolving(false);
    }
  };

  const handleAddToCart = () => {
    if (resolvedProduct) {
      addToCart(resolvedProduct.id, resolvedProduct);
      setResolvedProduct(null);
      setScanned(false);
    }
  };

  const handleViewDetails = () => {
    if (resolvedProduct) {
      const slug = resolvedProduct.slug;
      setResolvedProduct(null);
      router.push(`/product/${slug}`);
    }
  };

  const handleResetScan = () => {
    setResolvedProduct(null);
    setNotFoundCode(null);
    setIsOffline(false);
    setScanned(false);
  };

  return (
    <View style={styles.container}>
      {/* Native Camera View */}
      <CameraView
        style={StyleSheet.absoluteFillObject}
        facing="back"
        enableTorch={torch}
        barcodeScannerSettings={{
          barcodeTypes: ["code128", "ean13", "ean8", "upc_a", "upc_e", "qr"],
        }}
        onBarcodeScanned={scanned ? undefined : handleBarcodeScanned}
      />

      {/* Viewfinder Reticle Overlay */}
      <SafeAreaView style={styles.overlay}>
        {/* Top Header */}
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.circleBtn}
            onPress={() => router.back()}
          >
            <X size={20} color="#ffffff" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Scan Barcode</Text>
          <TouchableOpacity
            style={[styles.circleBtn, torch && styles.circleBtnActive]}
            onPress={() => setTorch(!torch)}
          >
            <Flashlight size={20} color={torch ? "#ea580c" : "#ffffff"} />
          </TouchableOpacity>
        </View>

        {/* Reticle Frame */}
        <View style={styles.reticleContainer}>
          <View style={styles.reticle}>
            <View style={[styles.corner, styles.cornerTL]} />
            <View style={[styles.corner, styles.cornerTR]} />
            <View style={[styles.corner, styles.cornerBL]} />
            <View style={[styles.corner, styles.cornerBR]} />
            {resolving && (
              <View style={styles.loadingOverlay}>
                <ActivityIndicator size="large" color="#ea580c" />
                <Text style={styles.loadingText}>Looking up product...</Text>
              </View>
            )}
          </View>
          <Text style={styles.helperText}>
            Align barcode (Code 128 / EAN-13) within the frame
          </Text>
        </View>
      </SafeAreaView>

      {/* Read-Only Product Modal Overlay */}
      <Modal
        visible={Boolean(resolvedProduct || notFoundCode)}
        transparent={true}
        animationType="slide"
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalContent}>
            {resolvedProduct ? (
              <>
                <View style={styles.productHeader}>
                  <View style={styles.productImageContainer}>
                    {resolvedProduct.imageUrl ? (
                      <Image
                        source={{ uri: resolvedProduct.imageUrl }}
                        style={styles.productImage}
                        resizeMode="contain"
                      />
                    ) : (
                      <Text style={styles.productEmoji}>{resolvedProduct.emoji || "📦"}</Text>
                    )}
                  </View>
                  <View style={styles.productInfo}>
                    <Text style={styles.productName} numberOfLines={2}>
                      {resolvedProduct.name}
                    </Text>
                    <Text style={styles.productUnit}>{resolvedProduct.unit}</Text>
                    <View style={styles.priceRow}>
                      <Text style={styles.productPrice}>
                        ₹{(resolvedProduct.price / 100).toFixed(2)}
                      </Text>
                      {resolvedProduct.mrp > resolvedProduct.price && (
                        <Text style={styles.productMrp}>
                          ₹{(resolvedProduct.mrp / 100).toFixed(2)}
                        </Text>
                      )}
                    </View>
                  </View>
                </View>

                {/* Stock Status Badge & Authorized Actions */}
                {(() => {
                  const isAvailable = resolvedProduct.availability
                    ? resolvedProduct.availability === "IN_STOCK"
                    : (resolvedProduct.isAvailable ?? (typeof resolvedProduct.stockQty === "number" ? resolvedProduct.stockQty > 0 : true));
                  const isAdmin = user?.role === "ADMIN";
                  const hasShortage = isAdmin && typeof resolvedProduct.stockQty === "number" && resolvedProduct.stockQty < 0;

                  return (
                    <>
                      <View style={styles.stockBadgeContainer}>
                        {hasShortage ? (
                          <Text style={styles.shortageBadge}>
                            ⚠️ Dark-Store Shortage ({resolvedProduct.stockQty} on hand)
                          </Text>
                        ) : !isAvailable ? (
                          <Text style={styles.outOfStockBadge}>Out of Stock</Text>
                        ) : (
                          <Text style={styles.inStockBadge}>
                            In Stock{isAdmin && typeof resolvedProduct.stockQty === "number" && resolvedProduct.stockQty > 0 ? ` (${resolvedProduct.stockQty} available)` : ""}
                          </Text>
                        )}
                      </View>

                      {/* Authorized Actions (Never mutates without tap) */}
                      <View style={styles.modalActions}>
                        <TouchableOpacity
                          style={[
                            styles.actionBtn,
                            !isAvailable && styles.actionBtnDisabled,
                          ]}
                          onPress={handleAddToCart}
                          disabled={!isAvailable}
                        >
                          <ShoppingBag size={16} color="#ffffff" />
                          <Text style={styles.actionBtnText}>Add to Cart</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.detailsBtn}
                          onPress={handleViewDetails}
                        >
                          <Text style={styles.detailsBtnText}>View Details</Text>
                          <ArrowRight size={14} color="#ea580c" />
                        </TouchableOpacity>
                      </View>
                    </>
                  );
                })()}

                <TouchableOpacity
                  style={styles.scanNextBtn}
                  onPress={handleResetScan}
                >
                  <RefreshCw size={14} color="#64748b" />
                  <Text style={styles.scanNextText}>Scan Another Code</Text>
                </TouchableOpacity>
              </>
            ) : isOffline ? (
              <>
                <View style={styles.notFoundContainer}>
                  <AlertTriangle size={36} color="#ef4444" />
                  <Text style={styles.notFoundTitle}>Network Connection Error</Text>
                  <Text style={styles.notFoundCode}>Scanned Code: {notFoundCode}</Text>
                  <Text style={styles.notFoundHelp}>
                    Could not reach QuickCart servers. Please verify your Wi-Fi or mobile data connection and try again.
                  </Text>
                  <TouchableOpacity
                    style={styles.primaryBtn}
                    onPress={handleResetScan}
                  >
                    <Text style={styles.primaryBtnText}>Retry Scan</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <>
                <View style={styles.notFoundContainer}>
                  <AlertTriangle size={36} color="#f59e0b" />
                  <Text style={styles.notFoundTitle}>Product Not Found</Text>
                  <Text style={styles.notFoundCode}>Code: {notFoundCode}</Text>
                  <Text style={styles.notFoundHelp}>
                    This item code is not currently registered in QuickCart catalog.
                  </Text>
                  <TouchableOpacity
                    style={styles.primaryBtn}
                    onPress={handleResetScan}
                  >
                    <Text style={styles.primaryBtnText}>Scan Again</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000000",
  },
  centerContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    backgroundColor: "#ffffff",
  },
  infoText: {
    marginTop: 12,
    fontSize: 14,
    color: "#64748b",
  },
  titleText: {
    fontSize: 20,
    fontWeight: "bold",
    color: "#0f172a",
    marginTop: 16,
  },
  subtitleText: {
    fontSize: 13,
    color: "#64748b",
    textAlign: "center",
    marginTop: 8,
    marginBottom: 24,
  },
  primaryBtn: {
    backgroundColor: "#ea580c",
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 12,
    alignItems: "center",
    width: "100%",
  },
  primaryBtnText: {
    color: "#ffffff",
    fontWeight: "bold",
    fontSize: 14,
  },
  secondaryBtn: {
    marginTop: 10,
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    alignItems: "center",
    width: "100%",
  },
  secondaryBtnText: {
    color: "#334155",
    fontWeight: "600",
    fontSize: 14,
  },
  backLink: {
    marginTop: 20,
    padding: 8,
  },
  backLinkText: {
    color: "#64748b",
    fontSize: 13,
    fontWeight: "600",
  },
  overlay: {
    flex: 1,
    justifyContent: "space-between",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  circleBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "rgba(0,0,0,0.5)",
    alignItems: "center",
    justifyContent: "center",
  },
  circleBtnActive: {
    backgroundColor: "#ffffff",
  },
  headerTitle: {
    color: "#ffffff",
    fontWeight: "bold",
    fontSize: 16,
  },
  reticleContainer: {
    alignItems: "center",
    marginBottom: 80,
  },
  reticle: {
    width: 260,
    height: 180,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.3)",
    backgroundColor: "transparent",
    position: "relative",
    justifyContent: "center",
    alignItems: "center",
  },
  corner: {
    position: "absolute",
    width: 24,
    height: 24,
    borderColor: "#ea580c",
  },
  cornerTL: { top: -2, left: -2, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 12 },
  cornerTR: { top: -2, right: -2, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 12 },
  cornerBL: { bottom: -2, left: -2, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 12 },
  cornerBR: { bottom: -2, right: -2, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 12 },
  helperText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "600",
    marginTop: 16,
    backgroundColor: "rgba(0,0,0,0.6)",
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
  },
  loadingOverlay: {
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.7)",
    padding: 16,
    borderRadius: 12,
  },
  loadingText: {
    color: "#ffffff",
    fontSize: 12,
    marginTop: 8,
    fontWeight: "600",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "flex-end",
  },
  modalContent: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 36,
  },
  productHeader: {
    flexDirection: "row",
    gap: 14,
  },
  productImageContainer: {
    width: 72,
    height: 72,
    borderRadius: 12,
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    alignItems: "center",
    justifyContent: "center",
  },
  productImage: {
    width: "90%",
    height: "90%",
  },
  productEmoji: {
    fontSize: 32,
  },
  productInfo: {
    flex: 1,
    justifyContent: "center",
  },
  productName: {
    fontSize: 15,
    fontWeight: "bold",
    color: "#0f172a",
  },
  productUnit: {
    fontSize: 12,
    color: "#64748b",
    marginTop: 2,
  },
  priceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  productPrice: {
    fontSize: 16,
    fontWeight: "900",
    color: "#0f172a",
  },
  productMrp: {
    fontSize: 12,
    color: "#94a3b8",
    textDecorationLine: "line-through",
  },
  stockBadgeContainer: {
    marginTop: 12,
  },
  inStockBadge: {
    fontSize: 11,
    fontWeight: "bold",
    color: "#16a34a",
    backgroundColor: "#dcfce7",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    alignSelf: "flex-start",
  },
  outOfStockBadge: {
    fontSize: 11,
    fontWeight: "bold",
    color: "#dc2626",
    backgroundColor: "#fee2e2",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    alignSelf: "flex-start",
  },
  shortageBadge: {
    fontSize: 11,
    fontWeight: "bold",
    color: "#7e22ce",
    backgroundColor: "#f3e8ff",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    alignSelf: "flex-start",
  },
  modalActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 16,
  },
  actionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#ea580c",
    paddingVertical: 12,
    borderRadius: 12,
  },
  actionBtnDisabled: {
    backgroundColor: "#94a3b8",
  },
  actionBtnText: {
    color: "#ffffff",
    fontWeight: "bold",
    fontSize: 13,
  },
  detailsBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#ea580c",
  },
  detailsBtnText: {
    color: "#ea580c",
    fontWeight: "bold",
    fontSize: 13,
  },
  scanNextBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 14,
    paddingVertical: 8,
  },
  scanNextText: {
    color: "#64748b",
    fontSize: 12,
    fontWeight: "600",
  },
  notFoundContainer: {
    alignItems: "center",
    paddingVertical: 12,
  },
  notFoundTitle: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#0f172a",
    marginTop: 10,
  },
  notFoundCode: {
    fontSize: 13,
    fontFamily: "monospace",
    color: "#475569",
    marginTop: 4,
    backgroundColor: "#f1f5f9",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  notFoundHelp: {
    fontSize: 12,
    color: "#64748b",
    textAlign: "center",
    marginTop: 8,
    marginBottom: 16,
  },
});
