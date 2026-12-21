import React, { useState, useCallback, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  FlatList,
  TouchableOpacity,
  Platform,
  StatusBar,
  Alert,
  RefreshControl,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Package, ChevronRight, RotateCcw } from "lucide-react-native";

import { useShopStore } from "../../store/useShopStore";
import { useAuthStore } from "../../store/useAuthStore";
import { OrderListSkeleton } from "../../components/Skeleton";
import { api } from "../../lib/api";
import { reorderToCart } from "../../lib/reorder";
import { ORDER_STATUS_CONFIG, formatMoney, formatDate } from "../../lib/format";
import { SEMART_COLORS, SPACING, RADII, SHADOWS, TABULAR_NUMS } from "../../lib/theme";
import type { Order, OrderStatus } from "../../lib/types";

export default function OrdersScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const authToken = useAuthStore((s) => s.authToken);
  const orders = useShopStore((s) => s.orders);

  const [filter, setFilter] = useState<"ALL" | "ACTIVE" | "DELIVERED" | "CANCELLED">("ALL");
  const [reorderingId, setReorderingId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const handleReorder = useCallback(
    async (order: Order) => {
      if (reorderingId) return;
      setReorderingId(order.id);
      try {
        const { addedCount, skippedCount } = await reorderToCart(order);
        if (addedCount === 0) {
          Alert.alert(
            "Items Unavailable",
            "None of the items in this order are currently in stock."
          );
          return;
        }
        if (skippedCount > 0) {
          Alert.alert(
            "Added to Cart",
            `Added ${addedCount} available item(s). ${skippedCount} item(s) were skipped because they are out of stock.`
          );
        }
        router.push("/(tabs)/cart");
      } finally {
        setReorderingId(null);
      }
    },
    [reorderingId, router]
  );

  const topPadding = Math.max(
    insets.top,
    Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12
  );

  const syncOrders = useCallback(async () => {
    if (!authToken) return;
    setSyncing(true);
    try {
      const serverOrders = await api.getOrders(authToken);
      if (Array.isArray(serverOrders) && serverOrders.length > 0) {
        serverOrders.forEach((so) => {
          if (so.items && so.items.length > 0) {
            useShopStore.getState().upsertOrder(so);
          }
        });
      }
    } catch (e) {
      console.log("Error syncing orders:", e);
    } finally {
      setSyncing(false);
    }
  }, [authToken]);

  React.useEffect(() => {
    syncOrders();
  }, [syncOrders]);

  const validOrders = useMemo(
    () => orders.filter((o) => o.items && o.items.length > 0),
    [orders]
  );

  const filteredOrders = useMemo(
    () =>
      validOrders.filter((o) => {
        if (filter === "ACTIVE")
          return o.status !== "DELIVERED" && o.status !== "CANCELLED";
        if (filter === "DELIVERED") return o.status === "DELIVERED";
        if (filter === "CANCELLED") return o.status === "CANCELLED";
        return true;
      }),
    [validOrders, filter]
  );

  const renderOrder = useCallback(
    ({ item: order }: { item: Order }) => {
      const statusConfig =
        ORDER_STATUS_CONFIG[order.status as OrderStatus] || ORDER_STATUS_CONFIG.PLACED;
      const itemCount = order.items.length;

      return (
        <TouchableOpacity
          style={styles.orderCard}
          onPress={() => router.push(`/order-details/${order.id}`)}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel={`Order ${order.orderNumber}, ${statusConfig.label}, total ${formatMoney(order.total)}`}
        >
          <View style={styles.orderHeader}>
            <View>
              <Text style={styles.orderNum}>Order #{order.orderNumber}</Text>
              <Text style={styles.orderDate}>{formatDate(order.createdAt)}</Text>
            </View>

            <View style={[styles.statusBadge, { backgroundColor: statusConfig.bg }]}>
              <View style={[styles.statusDot, { backgroundColor: statusConfig.dot }]} />
              <Text style={[styles.statusText, { color: statusConfig.text }]}>
                {statusConfig.label}
              </Text>
            </View>
          </View>

          <View style={styles.divider} />

          <View style={styles.orderDetailsRow}>
            <View>
              <Text style={styles.itemsCount}>
                {itemCount} {itemCount === 1 ? "Item" : "Items"}
              </Text>
              <Text style={styles.paymentMethodText}>
                {order.paymentMethod === "COD"
                  ? "Cash / UPI at door"
                  : `Paid via ${order.paymentMethod}`}
              </Text>
            </View>

            <View style={styles.totalWrapper}>
              <TouchableOpacity
                style={styles.reorderBtn}
                onPress={(e) => {
                  e.stopPropagation();
                  handleReorder(order);
                }}
                disabled={reorderingId === order.id}
                activeOpacity={0.8}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                accessibilityRole="button"
                accessibilityLabel={`Reorder items from order ${order.orderNumber}`}
              >
                <RotateCcw size={12} color={SEMART_COLORS.orange} />
                <Text style={styles.reorderText}>
                  {reorderingId === order.id ? "Adding..." : "Reorder"}
                </Text>
              </TouchableOpacity>
              <Text style={styles.totalText}>{formatMoney(order.total)}</Text>
              <ChevronRight size={16} color={SEMART_COLORS.subtle} />
            </View>
          </View>
        </TouchableOpacity>
      );
    },
    [handleReorder, reorderingId, router]
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={[styles.header, { paddingTop: topPadding + 6 }]}>
        <Package size={20} color={SEMART_COLORS.orange} />
        <Text style={styles.headerTitle}>Your Orders ({validOrders.length})</Text>
      </View>

      {/* Filter Chips */}
      <View style={styles.filterRow}>
        {(["ALL", "ACTIVE", "DELIVERED", "CANCELLED"] as const).map((f) => (
          <TouchableOpacity
            key={f}
            style={[styles.filterChip, filter === f && styles.filterChipActive]}
            onPress={() => setFilter(f)}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityState={{ selected: filter === f }}
            accessibilityLabel={`Filter orders: ${f}`}
          >
            <Text style={[styles.filterText, filter === f && styles.filterTextActive]}>
              {f}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {syncing && validOrders.length === 0 ? (
        <OrderListSkeleton count={4} />
      ) : filteredOrders.length === 0 ? (
        <View style={styles.emptyContainer}>
          <View style={styles.emptyIconCircle}>
            <Package size={40} color={SEMART_COLORS.orange} />
          </View>
          <Text style={styles.emptyTitle}>
            {filter === "ALL" ? "Abhi tak koi order nahi" : `No ${filter.toLowerCase()} orders`}
          </Text>
          <Text style={styles.emptySubtitle}>
            Jab aap order place karoge, uski live tracking yahan dikhegi.
          </Text>
          <TouchableOpacity
            style={styles.shopBtn}
            onPress={() => router.push("/(tabs)")}
            accessibilityRole="button"
            accessibilityLabel="Browse products"
          >
            <Text style={styles.shopBtnText}>BROWSE PRODUCTS</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={filteredOrders}
          keyExtractor={(item) => item.id}
          renderItem={renderOrder}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={syncing}
              onRefresh={syncOrders}
              colors={[SEMART_COLORS.orange]}
            />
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
    gap: 8,
    backgroundColor: SEMART_COLORS.white,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: SEMART_COLORS.line,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  filterRow: {
    flexDirection: "row",
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    gap: 8,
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
    fontSize: 11,
    fontWeight: "800",
    color: SEMART_COLORS.muted,
  },
  filterTextActive: {
    color: SEMART_COLORS.orange,
  },
  emptyContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  emptyIconCircle: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: SPACING.lg,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  emptySubtitle: {
    fontSize: 13,
    color: SEMART_COLORS.muted,
    textAlign: "center",
    marginTop: 6,
    marginBottom: 20,
    lineHeight: 19,
  },
  shopBtn: {
    backgroundColor: SEMART_COLORS.orange,
    borderRadius: RADII.md,
    paddingHorizontal: 22,
    minHeight: 46,
    justifyContent: "center",
  },
  shopBtnText: {
    color: SEMART_COLORS.white,
    fontSize: 12.5,
    fontWeight: "900",
  },
  scrollContent: {
    padding: SPACING.md,
    paddingBottom: 90,
  },
  orderCard: {
    backgroundColor: SEMART_COLORS.white,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    padding: 14,
    marginBottom: SPACING.md,
    ...SHADOWS.card,
  },
  orderHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  orderNum: {
    ...TABULAR_NUMS,
    fontSize: 14.5,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  orderDate: {
    fontSize: 11,
    color: SEMART_COLORS.muted,
    marginTop: 2,
  },
  statusBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADII.pill,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 10.5,
    fontWeight: "800",
  },
  divider: {
    height: 1,
    backgroundColor: SEMART_COLORS.borderLight,
    marginVertical: 10,
  },
  orderDetailsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  itemsCount: {
    fontSize: 13,
    fontWeight: "800",
    color: SEMART_COLORS.slate700,
  },
  paymentMethodText: {
    fontSize: 11,
    color: SEMART_COLORS.muted,
    marginTop: 1,
  },
  totalWrapper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  reorderBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
    paddingHorizontal: 10,
    minHeight: 32,
    borderRadius: RADII.sm,
  },
  reorderText: {
    fontSize: 11.5,
    fontWeight: "800",
    color: SEMART_COLORS.orange,
  },
  totalText: {
    ...TABULAR_NUMS,
    fontSize: 15.5,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
});
