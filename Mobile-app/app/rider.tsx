import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator, Alert, Linking, Platform, RefreshControl, SafeAreaView, ScrollView, StatusBar, StyleSheet, Text,
  TouchableOpacity, View,
} from "react-native";
import { useRouter } from "expo-router";
import { ArrowLeft, Navigation, Phone } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuthStore } from "../store/useAuthStore";
import { formatMoney } from "../lib/format";
import { mapsUrl, riderApi, type RiderOrders } from "../lib/riderApi";

export default function RiderScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const authToken = useAuthStore((s) => s.authToken);
  const [data, setData] = useState<RiderOrders | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isRider = user?.role === "RIDER";
  const topPadding = Math.max(insets.top, Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12);

  const load = useCallback(async () => {
    if (!authToken) return;
    try {
      setError(null);
      setData(await riderApi.orders(authToken));
    } catch (e: any) {
      setError(e?.message ?? "Could not load orders");
    } finally {
      setLoading(false);
    }
  }, [authToken]);

  useEffect(() => {
    if (isRider) void load();
  }, [isRider, load]);

  if (!isRider) {
    return (
      <SafeAreaView style={styles.center}>
        <Text style={styles.muted}>This screen is for delivery riders.</Text>
        <TouchableOpacity onPress={() => router.back()}><Text style={styles.link}>Go back</Text></TouchableOpacity>
      </SafeAreaView>
    );
  }

  const deliver = (orderId: string, amount: number, method: "CASH" | "UPI") => {
    Alert.alert(
      "Confirm delivery",
      `${method === "CASH" ? "Cash" : "UPI to store QR"} ${formatMoney(amount)} collected?`,
      [
        { text: "Not yet", style: "cancel" },
        {
          text: "Delivered",
          onPress: async () => {
            if (!authToken) return;
            setBusyId(orderId);
            try {
              await riderApi.deliver(authToken, orderId, method);
              await load();
            } catch (e: any) {
              Alert.alert("Could not mark delivered", e?.message ?? "Try again");
            } finally {
              setBusyId(null);
            }
          },
        },
      ],
    );
  };

  const open = data?.assignments.filter((a) => !a.deliveredAt) ?? [];
  const done = data?.assignments.filter((a) => a.deliveredAt) ?? [];

  return (
    <SafeAreaView style={styles.screen}>
      <View style={[styles.header, { paddingTop: topPadding }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={12}><ArrowLeft size={22} color="#0f172a" /></TouchableOpacity>
        <Text style={styles.title}>Rider</Text>
        <View style={{ width: 22 }} />
      </View>
      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} />
      ) : (
        <ScrollView
          contentContainerStyle={styles.body}
          refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}
        >
          {data && (
            <View style={styles.cashCard}>
              <Text style={styles.cashLabel}>Cash in hand (to deposit)</Text>
              <Text style={styles.cashValue}>{formatMoney(data.cashInHand.pending)}</Text>
            </View>
          )}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Text style={styles.section}>To deliver ({open.length})</Text>
          {open.length === 0 && !error ? <Text style={styles.muted}>No orders assigned right now.</Text> : null}
          {open.map((a) => (
            <View key={a.id} style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.orderNo}>#{a.order.orderNumber}</Text>
                <Text style={styles.total}>{formatMoney(a.order.total)}</Text>
              </View>
              <Text style={styles.name}>{a.order.customerName}</Text>
              <Text style={styles.address}>{a.order.addressLine}</Text>
              <Text style={styles.items} numberOfLines={2}>
                {a.order.items.map((i) => `${i.name} x${i.qtyMilli / 1000}`).join(", ")}
              </Text>
              {a.order.paymentStatus === "COLLECTED" ? <Text style={styles.paid}>Already paid</Text> : null}
              <View style={styles.actions}>
                <TouchableOpacity style={styles.outlineBtn} onPress={() => Linking.openURL(`tel:${a.order.customerPhone}`)}>
                  <Phone size={16} color="#0f172a" /><Text style={styles.outlineText}>Call</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.outlineBtn} onPress={() => Linking.openURL(mapsUrl(a.order.addressLine))}>
                  <Navigation size={16} color="#0f172a" /><Text style={styles.outlineText}>Navigate</Text>
                </TouchableOpacity>
              </View>
              {a.order.status === "OUT_FOR_DELIVERY" ? (
                <View style={styles.actions}>
                  <TouchableOpacity disabled={busyId === a.orderId} style={[styles.primaryBtn, { flex: 1 }]} onPress={() => deliver(a.orderId, a.order.total, "CASH")}>
                    <Text style={styles.primaryText}>Delivered, cash {formatMoney(a.order.total)}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity disabled={busyId === a.orderId} style={[styles.primaryBtn, styles.upiBtn, { flex: 1 }]} onPress={() => deliver(a.orderId, a.order.total, "UPI")}>
                    <Text style={styles.primaryText}>Delivered, UPI</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <Text style={styles.muted}>Waiting for the store to dispatch ({a.order.status.toLowerCase()})</Text>
              )}
            </View>
          ))}
          {done.length > 0 ? <Text style={styles.section}>Delivered recently</Text> : null}
          {done.map((a) => (
            <View key={a.id} style={[styles.card, { opacity: 0.75 }]}>
              <View style={styles.rowBetween}>
                <Text style={styles.orderNo}>#{a.order.orderNumber}</Text>
                <Text style={styles.total}>{a.codMethod ? `${a.codMethod} ${formatMoney(a.codCollected)}` : "Prepaid"}</Text>
              </View>
              <Text style={styles.address}>{a.order.customerName}</Text>
            </View>
          ))}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#f8fafc" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 12, backgroundColor: "#fff", borderBottomWidth: 1, borderBottomColor: "#e2e8f0" },
  title: { fontSize: 17, fontWeight: "800", color: "#0f172a" },
  body: { padding: 16, gap: 12 },
  cashCard: { backgroundColor: "#101b2d", borderRadius: 14, padding: 16 },
  cashLabel: { color: "#94a3b8", fontSize: 12, fontWeight: "700" },
  cashValue: { color: "#fff", fontSize: 26, fontWeight: "900", marginTop: 4 },
  section: { fontSize: 13, fontWeight: "800", color: "#475569", marginTop: 8 },
  card: { backgroundColor: "#fff", borderRadius: 14, padding: 14, gap: 6, borderWidth: 1, borderColor: "#e2e8f0" },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  orderNo: { fontSize: 15, fontWeight: "800", color: "#0f172a" },
  total: { fontSize: 15, fontWeight: "800", color: "#f65a0a" },
  name: { fontSize: 14, fontWeight: "700", color: "#0f172a" },
  address: { fontSize: 13, color: "#475569" },
  items: { fontSize: 12, color: "#64748b" },
  paid: { fontSize: 12, fontWeight: "800", color: "#15803d" },
  actions: { flexDirection: "row", gap: 8, marginTop: 6 },
  outlineBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 10, paddingVertical: 10 },
  outlineText: { fontSize: 13, fontWeight: "700", color: "#0f172a" },
  primaryBtn: { backgroundColor: "#f65a0a", borderRadius: 10, paddingVertical: 12, alignItems: "center" },
  upiBtn: { backgroundColor: "#15803d" },
  primaryText: { color: "#fff", fontSize: 13, fontWeight: "800" },
  muted: { color: "#64748b", fontSize: 13 },
  link: { color: "#f65a0a", fontWeight: "700" },
  error: { color: "#dc2626", fontSize: 13, fontWeight: "600" },
});
