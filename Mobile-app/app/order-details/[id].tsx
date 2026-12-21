import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  Platform,
  StatusBar,
  Linking,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowLeft, MapPin, CreditCard, Ban, RotateCcw, Phone, Share2, ListChecks } from "lucide-react-native";

import { useShopStore } from "../../store/useShopStore";
import { useAuthStore } from "../../store/useAuthStore";
import { useCatalogStore } from "../../store/useCatalogStore";
import { OrderStatusTimeline } from "../../components/OrderStatusTimeline";
import { Toast } from "../../components/Toast";
import { ORDER_STATUS_CONFIG, formatMoney, formatDate } from "../../lib/format";
import { SEMART_COLORS, SPACING, RADII, SHADOWS, TABULAR_NUMS } from "../../lib/theme";
import { api } from "../../lib/api";
import { reorderToCart } from "../../lib/reorder";
import type { Order, OrderStatus } from "../../lib/types";

export default function OrderDetailsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();

  const topPadding = Math.max(insets.top, Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12);

  const user = useAuthStore((s) => s.user);
  const authToken = useAuthStore((s) => s.authToken);
  const orders = useShopStore((s) => s.orders);
  const supportPhone = useCatalogStore((s) => s.config.supportPhone);

  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    async function loadOrder() {
      if (!id) return;
      const local = orders.find((o) => o.id === id);
      if (local && local.items && local.items.length > 0) {
        setOrder(local);
        setLoading(false);
      }
      try {
        const fetched = await api.getOrder(id, authToken);
        if (fetched) setOrder(fetched);
      } catch (e) {
        console.log("Error fetching order detail:", e);
      } finally {
        setLoading(false);
      }
    }
    loadOrder();
  }, [id, orders, user?.email, user?.phone]);

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color="#ea580c" />
        </View>
      </SafeAreaView>
    );
  }

  if (!order) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.notFoundBox}>
          <Text style={styles.notFoundText}>Order not found</Text>
          <TouchableOpacity style={styles.backBtn} onPress={() => router.replace("/(tabs)/orders")}>
            <Text style={styles.backBtnText}>Go to Orders</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const statusConfig =
    ORDER_STATUS_CONFIG[order.status as OrderStatus] || ORDER_STATUS_CONFIG.PLACED;
  const canCancel = order.status === "PLACED";

  const handleReorder = async () => {
    if (!order || reordering) return;
    setReordering(true);
    try {
      const { addedCount, skippedCount } = await reorderToCart(order);
      if (addedCount === 0) {
        setToastMessage("None of these items are currently in stock.");
        return;
      }
      if (skippedCount > 0) {
        setToastMessage(`Added ${addedCount} items (${skippedCount} out of stock)`);
      }
      router.push("/(tabs)/cart");
    } finally {
      setReordering(false);
    }
  };

  const handleCallStore = async () => {
    const cleanPhone = (supportPhone || "+91 90000 00000").replace(/\s+/g, "");
    const url = `tel:${cleanPhone}`;
    try {
      const supported = await Linking.canOpenURL(url);
      if (supported) {
        await Linking.openURL(url);
      } else {
        setToastMessage(`Call Semart store: ${supportPhone || "+91 90000 00000"}`);
      }
    } catch {
      setToastMessage(`Call Semart store: ${supportPhone || "+91 90000 00000"}`);
    }
  };

  const handleCancelOrder = async () => {
    if (!order || cancelling) return;
    setCancelling(true);
    try {
      const res = await api.cancelOrder(order.id, user?.email, user?.phone, authToken);
      if (res.success && res.order) {
        const mergedOrder: Order = {
          ...order,
          ...res.order,
          address: res.order.address ?? order.address,
        };
        setOrder(mergedOrder);
        useShopStore.getState().upsertOrder(mergedOrder);
        setToastMessage("Order cancelled successfully");

        // Immediately adjust local QuickCoins & sync authoritative balance from server
        const currentCoins = useAuthStore.getState().tokenBalance;
        const optimisticCoins = Math.max(
          0,
          currentCoins - (order.tokensEarned ?? 0) + (order.tokensRedeemed ?? 0)
        );
        useAuthStore.getState().setTokenBalance(optimisticCoins);
        if (user?.email || user?.phone) {
          api
            .getTokenBalance(authToken)
            .then((tb) => {
              if (typeof tb === "number") useAuthStore.getState().setTokenBalance(tb);
            })
            .catch(() => {});
        }

        // Force-refresh catalog cache so restored stock appears immediately across app
        useCatalogStore.getState().refreshCatalog(true).catch(() => {});
      } else {
        setToastMessage(res.error || "Failed to cancel order");
      }
    } catch {
      setToastMessage("Network error. Could not cancel order.");
    } finally {
      setCancelling(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={[styles.header, { paddingTop: topPadding + 6 }]}>
        <TouchableOpacity
          style={styles.backBtnPadding}
          onPress={() => router.push("/(tabs)/orders")}
          accessibilityRole="button"
          accessibilityLabel="Back to orders"
        >
          <ArrowLeft size={20} color={SEMART_COLORS.navy} />
        </TouchableOpacity>
        <View>
          <Text style={styles.headerTitle}>Order #{order.orderNumber}</Text>
          <Text style={styles.headerSub}>{formatDate(order.createdAt)}</Text>
        </View>
      </View>


      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        {/* Status Header Badge */}
        <View style={[styles.statusCard, { backgroundColor: statusConfig.bg }]}>
          <View style={[styles.statusDot, { backgroundColor: statusConfig.dot }]} />
          <Text style={[styles.statusText, { color: statusConfig.text }]}>
            STATUS: {statusConfig.label.toUpperCase()}
          </Text>
        </View>

        {/* Live Timeline */}
        <OrderStatusTimeline status={order.status} statusHistory={order.statusHistory} />

        {/* Delivery Address Card */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <MapPin size={18} color="#ea580c" />
            <Text style={styles.cardTitle}>Delivery Address</Text>
          </View>
          <Text style={styles.addrName}>
            {order.address?.name || order.customerName || "Customer"}
            {order.address?.phone || order.customerPhone
              ? ` (${order.address?.phone || order.customerPhone})`
              : ""}
          </Text>
          <Text style={styles.addrText}>
            {order.address
              ? `${order.address.line1}, ${order.address.landmark ? `${order.address.landmark}, ` : ""}${order.address.city} - ${order.address.pincode}`
              : order.addressLine || ""}
          </Text>
        </View>

        {/* Ordered Items List */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Order Items ({(order.items || []).length})</Text>
          <View style={styles.itemsList}>
            {(order.items || []).map((item, index) => (
              <View key={index} style={styles.itemRow}>
                <View style={styles.itemImageWrapper}>
                  {item.imageUrl ? (
                    <Image source={{ uri: item.imageUrl }} style={styles.itemImage} resizeMode="contain" />
                  ) : (
                    <Text style={styles.itemEmoji}>{item.emoji || "📦"}</Text>
                  )}
                </View>

                <View style={styles.itemDetails}>
                  <Text style={styles.itemName}>{item.name}</Text>
                  <Text style={styles.itemUnit}>{item.unit} x {item.quantity}</Text>
                </View>

                <Text style={styles.itemSubtotal}>{formatMoney(item.subtotal)}</Text>
              </View>
            ))}
          </View>
        </View>

        {/* Payment & Bill Details */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <CreditCard size={18} color="#ea580c" />
            <Text style={styles.cardTitle}>Payment Details</Text>
          </View>

          <View style={styles.billRow}>
            <Text style={styles.billLabel}>Payment Method</Text>
            <Text style={styles.billValue}>
              {order.paymentMethod === "COD" ? "Cash / UPI at Door" : order.paymentMethod}
            </Text>
          </View>

          <View style={styles.billRow}>
            <Text style={styles.billLabel}>Payment Status</Text>
            <Text style={styles.billValue}>{order.paymentStatus}</Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.billRow}>
            <Text style={styles.billLabel}>Item Subtotal</Text>
            <Text style={styles.billValue}>{formatMoney(order.subtotal)}</Text>
          </View>

          <View style={styles.billRow}>
            <Text style={styles.billLabel}>Delivery Fee</Text>
            <Text style={styles.billValue}>
              {order.deliveryFee === 0 ? "FREE" : formatMoney(order.deliveryFee)}
            </Text>
          </View>

          <View style={styles.billRow}>
            <Text style={styles.billLabel}>Platform Fee</Text>
            <Text style={styles.billValue}>{formatMoney(order.platformFee)}</Text>
          </View>

          {order.discount > 0 ? (
            <View style={styles.billRow}>
              <Text style={styles.discountLabel}>Coupon Discount ({order.couponCode})</Text>
              <Text style={styles.discountValue}>-{formatMoney(order.discount)}</Text>
            </View>
          ) : null}

          {(order.tokenDiscount ?? 0) > 0 ? (
            <View style={styles.billRow}>
              <Text style={styles.tokenDiscountLabel}>QuickCoins ({order.tokensRedeemed} coins)</Text>
              <Text style={styles.tokenDiscountValue}>-{formatMoney(order.tokenDiscount!)}</Text>
            </View>
          ) : null}

          {(order.tokensEarned ?? 0) > 0 ? (
            <View style={styles.billRow}>
              <Text style={styles.tokenEarnedLabel}>QuickCoins awarded</Text>
              <Text style={styles.tokenEarnedValue}>+{order.tokensEarned} coins</Text>
            </View>
          ) : null}

          <View style={styles.divider} />

          <View style={styles.billRow}>
            <Text style={styles.grandTotalLabel}>Grand Total</Text>
            <Text style={styles.grandTotalValue}>{formatMoney(order.total)}</Text>
          </View>
        </View>

        {/* Reorder & Call Store Actions */}
        <View style={styles.actionRow}>
          <TouchableOpacity
            style={[styles.reorderBtn, reordering && { opacity: 0.7 }]}
            onPress={handleReorder}
            disabled={reordering}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Reorder items from this order"
          >
            {reordering ? (
              <ActivityIndicator size="small" color={SEMART_COLORS.white} />
            ) : (
              <>
                <RotateCcw size={16} color={SEMART_COLORS.white} />
                <Text style={styles.reorderBtnText}>REORDER</Text>
              </>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.callStoreBtn}
            onPress={handleCallStore}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={`Call Semart store at ${supportPhone || "+91 90000 00000"}`}
          >
            <Phone size={16} color={SEMART_COLORS.orange} />
            <Text style={styles.callStoreBtnText}>CALL STORE</Text>
          </TouchableOpacity>
        </View>

        {/* Share on WhatsApp & Save as List */}
        <View style={styles.actionRow}>
          <TouchableOpacity
            style={styles.callStoreBtn}
            onPress={() => {
              const summary =
                `Order #${order.orderNumber} (${statusConfig.label})\n` +
                (order.items || [])
                  .map((i) => `• ${i.name} × ${i.quantity} = ${formatMoney(i.subtotal)}`)
                  .join("\n") +
                `\nTotal: ${formatMoney(order.total)}`;
              Linking.openURL(`https://wa.me/?text=${encodeURIComponent(summary)}`).catch(() =>
                setToastMessage("Could not open WhatsApp")
              );
            }}
            activeOpacity={0.85}
          >
            <Share2 size={15} color={SEMART_COLORS.orange} />
            <Text style={styles.callStoreBtnText}>SHARE ON WHATSAPP</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.callStoreBtn}
            onPress={async () => {
              const res = await api.createList({ orderId: order.id }, authToken);
              if (res.success) {
                setToastMessage(`Saved "${res.list?.name}" to My Lists`);
                router.push("/lists" as any);
              } else {
                setToastMessage(res.error || "Could not save list");
              }
            }}
            activeOpacity={0.85}
          >
            <ListChecks size={15} color={SEMART_COLORS.orange} />
            <Text style={styles.callStoreBtnText}>SAVE AS LIST</Text>
          </TouchableOpacity>
        </View>

        {/* Self-Cancel Action */}
        {canCancel ? (
          <TouchableOpacity
            style={[styles.cancelBtn, cancelling && { opacity: 0.7 }]}
            onPress={handleCancelOrder}
            disabled={cancelling}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Cancel order"
          >
            {cancelling ? (
              <ActivityIndicator size="small" color="#dc2626" />
            ) : (
              <>
                <Ban size={16} color="#dc2626" />
                <Text style={styles.cancelBtnText}>CANCEL ORDER</Text>
              </>
            )}
          </TouchableOpacity>
        ) : null}
      </ScrollView>

      <Toast message={toastMessage} onHide={() => setToastMessage(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#f8fafc",
  },
  loadingBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  notFoundBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  notFoundText: {
    fontSize: 16,
    fontWeight: "800",
    color: "#0f172a",
  },
  backBtn: {
    marginTop: 12,
    backgroundColor: "#ea580c",
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
  },
  backBtnText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "900",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#ffffff",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
    gap: 12,
  },
  backBtnPadding: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "900",
    color: "#0f172a",
  },
  headerSub: {
    fontSize: 11,
    color: "#94a3b8",
  },
  scrollContent: {
    padding: 12,
    paddingBottom: 40,
  },
  statusCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    borderRadius: 12,
    gap: 8,
    marginBottom: 8,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 12,
    fontWeight: "900",
    letterSpacing: 0.5,
  },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    padding: 14,
    marginBottom: 12,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 8,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: "900",
    color: "#0f172a",
    marginBottom: 8,
  },
  addrName: {
    fontSize: 13,
    fontWeight: "800",
    color: "#334155",
  },
  addrText: {
    fontSize: 11,
    color: "#64748b",
    marginTop: 2,
  },
  itemsList: {
    marginTop: 4,
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },
  itemImageWrapper: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: "#f8fafc",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  itemImage: {
    width: "80%",
    height: "80%",
  },
  itemEmoji: {
    fontSize: 20,
  },
  itemDetails: {
    flex: 1,
  },
  itemName: {
    fontSize: 12,
    fontWeight: "800",
    color: "#0f172a",
  },
  itemUnit: {
    fontSize: 10,
    color: "#94a3b8",
  },
  itemSubtotal: {
    ...TABULAR_NUMS,
    fontSize: 13,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  billRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginVertical: 3,
  },
  billLabel: {
    fontSize: 12,
    color: SEMART_COLORS.muted,
    fontWeight: "600",
  },
  billValue: {
    ...TABULAR_NUMS,
    fontSize: 12,
    color: SEMART_COLORS.navy,
    fontWeight: "800",
  },
  discountLabel: {
    fontSize: 12,
    color: "#16a34a",
    fontWeight: "700",
  },
  discountValue: {
    fontSize: 12,
    color: "#16a34a",
    fontWeight: "900",
  },
  tokenDiscountLabel: {
    fontSize: 12,
    color: "#d97706",
    fontWeight: "700",
  },
  tokenDiscountValue: {
    fontSize: 12,
    color: "#d97706",
    fontWeight: "900",
  },
  tokenEarnedLabel: {
    fontSize: 12,
    color: "#d97706",
    fontWeight: "600",
    fontStyle: "italic",
  },
  tokenEarnedValue: {
    fontSize: 12,
    color: "#d97706",
    fontWeight: "800",
  },
  divider: {
    height: 1,
    backgroundColor: "#e2e8f0",
    marginVertical: 6,
  },
  grandTotalLabel: {
    fontSize: 14,
    fontWeight: "900",
    color: "#0f172a",
  },
  grandTotalValue: {
    ...TABULAR_NUMS,
    fontSize: 17,
    fontWeight: "900",
    color: SEMART_COLORS.orange,
  },
  actionRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 10,
  },
  reorderBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SEMART_COLORS.orange,
    borderRadius: RADII.md + 2,
    minHeight: 48,
    gap: 8,
  },
  reorderBtnText: {
    color: SEMART_COLORS.white,
    fontSize: 13,
    fontWeight: "900",
    letterSpacing: 0.5,
  },
  callStoreBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
    borderRadius: RADII.md + 2,
    minHeight: 48,
    gap: 8,
  },
  callStoreBtnText: {
    color: SEMART_COLORS.orange,
    fontSize: 13,
    fontWeight: "900",
    letterSpacing: 0.5,
  },
  cancelBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SEMART_COLORS.redBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.redBorder,
    borderRadius: RADII.md + 2,
    minHeight: 48,
    gap: 8,
  },
  cancelBtnText: {
    color: "#dc2626",
    fontSize: 13,
    fontWeight: "900",
    letterSpacing: 0.5,
  },
});
