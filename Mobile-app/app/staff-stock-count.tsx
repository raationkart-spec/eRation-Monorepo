import React, { useCallback, useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Vibration,
  SafeAreaView,
  FlatList,
  TextInput,
  Alert,
} from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import {
  X,
  Flashlight,
  ClipboardCheck,
  Plus,
  Minus,
  RefreshCw,
  AlertTriangle,
} from "lucide-react-native";
import { API_BASE_URL } from "../lib/api";
import { useAuthStore } from "../store/useAuthStore";

interface AuditSummary {
  id: string;
  title: string | null;
  scope: string;
  scopeValue: string | null;
  status: string;
  _count?: { lines: number };
}

interface CountedLine {
  id: string;
  productId: string;
  systemQtyMilliAtCount: number;
  countedQtyMilli: number;
  deltaMilli: number;
  product: {
    id: string;
    name: string;
    uom: string;
    isLoose: boolean;
    qtyStepMilli: number;
  };
}

export default function StaffStockCountScreen() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const authToken = useAuthStore((s) => s.authToken);
  const [permission, requestPermission] = useCameraPermissions();

  const [audits, setAudits] = useState<AuditSummary[]>([]);
  const [selectedAudit, setSelectedAudit] = useState<AuditSummary | null>(null);
  const [loadingAudits, setLoadingAudits] = useState(true);
  const [torch, setTorch] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastLine, setLastLine] = useState<CountedLine | null>(null);
  const [customQty, setCustomQty] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isStaff =
    Boolean(authToken) &&
    (user?.role === "ADMIN" || user?.role === "MANAGER");

  const loadAudits = useCallback(async () => {
    if (!authToken) return;
    setLoadingAudits(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/admin/stock-audits`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed to load audits");
        return;
      }
      const open = (data.audits || []).filter(
        (a: AuditSummary) => a.status !== "APPLIED" && a.status !== "CANCELLED"
      );
      setAudits(open);
    } catch {
      setErrorMsg("Network error loading audits");
    } finally {
      setLoadingAudits(false);
    }
  }, [authToken]);

  useEffect(() => {
    if (isStaff) {
      loadAudits();
    }
  }, [isStaff, loadAudits]);

  if (!isStaff) {
    return (
      <SafeAreaView style={styles.center}>
        <AlertTriangle size={44} color="#ea580c" />
        <Text style={styles.title}>Staff Access Only</Text>
        <Text style={styles.subtitle}>
          This screen is restricted to ADMIN and MANAGER accounts.
        </Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={() => router.back()}>
          <Text style={styles.primaryBtnText}>Go Back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const createQuickAudit = async () => {
    if (!authToken) return;
    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/admin/stock-audits`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          title: `Mobile Count ${new Date().toLocaleDateString("en-IN")}`,
          scope: "ALL",
          status: "COUNTING",
        }),
      });
      const data = await res.json();
      if (res.ok && data.audit) {
        setSelectedAudit(data.audit);
        loadAudits();
      } else {
        Alert.alert("Error", data.error || "Could not create audit");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const postCount = async (payload: {
    barcode?: string;
    productId?: string;
    countedQtyMilli?: number;
    incrementQtyMilli?: number;
    mode?: "set" | "add";
  }) => {
    if (!selectedAudit || !authToken) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `${API_BASE_URL}/api/admin/stock-audits/${selectedAudit.id}/count`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed to record count");
        return;
      }
      setLastLine(data.line);
      setCustomQty((data.line.countedQtyMilli / 1000).toString());
    } catch {
      setErrorMsg("Network error submitting count");
    } finally {
      setSubmitting(false);
    }
  };

  const handleBarcodeScanned = async ({ data }: { data: string }) => {
    if (scanned || submitting) return;
    setScanned(true);
    Vibration.vibrate(80);
    await postCount({ barcode: data, mode: "add" });
  };

  if (!selectedAudit) {
    return (
      <SafeAreaView style={styles.listContainer}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.iconBtn}>
            <X size={22} color="#0f172a" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Staff: Stock Count</Text>
          <TouchableOpacity onPress={loadAudits} style={styles.iconBtn}>
            <RefreshCw size={20} color="#0f172a" />
          </TouchableOpacity>
        </View>

        {errorMsg ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        <TouchableOpacity
          style={[styles.primaryBtn, { marginHorizontal: 16, marginBottom: 12 }]}
          onPress={createQuickAudit}
          disabled={submitting}
        >
          <Text style={styles.primaryBtnText}>
            {submitting ? "Creating..." : "+ Start New Mobile Count"}
          </Text>
        </TouchableOpacity>

        {loadingAudits ? (
          <ActivityIndicator size="large" color="#ea580c" style={{ marginTop: 40 }} />
        ) : (
          <FlatList
            data={audits}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ padding: 16, gap: 10 }}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                No open stock audits. Tap above to start a new count.
              </Text>
            }
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.auditCard}
                onPress={() => setSelectedAudit(item)}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <ClipboardCheck size={20} color="#ea580c" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.auditTitle}>
                      {item.title || `Audit #${item.id.slice(-6)}`}
                    </Text>
                    <Text style={styles.auditMeta}>
                      {item.scope}
                      {item.scopeValue ? `: ${item.scopeValue}` : ""} •{" "}
                      {item._count?.lines ?? 0} items
                    </Text>
                  </View>
                  <Text style={styles.badge}>{item.status}</Text>
                </View>
              </TouchableOpacity>
            )}
          />
        )}
      </SafeAreaView>
    );
  }

  if (!permission) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#ea580c" />
      </SafeAreaView>
    );
  }

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.center}>
        <Text style={styles.title}>Camera Permission Needed</Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={requestPermission}>
          <Text style={styles.primaryBtnText}>Grant Camera</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.cameraRoot}>
      <CameraView
        style={StyleSheet.absoluteFillObject}
        facing="back"
        enableTorch={torch}
        barcodeScannerSettings={{
          barcodeTypes: ["code128", "ean13", "ean8", "upc_a", "upc_e", "qr"],
        }}
        onBarcodeScanned={scanned ? undefined : handleBarcodeScanned}
      />

      <SafeAreaView style={styles.overlayTop}>
        <TouchableOpacity
          style={styles.camBtn}
          onPress={() => {
            setSelectedAudit(null);
            setLastLine(null);
            setScanned(false);
          }}
        >
          <X size={22} color="#ffffff" />
        </TouchableOpacity>
        <View style={styles.auditPill}>
          <Text style={styles.auditPillText} numberOfLines={1}>
            {selectedAudit.title || `Audit #${selectedAudit.id.slice(-6)}`}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.camBtn}
          onPress={() => setTorch((t) => !t)}
        >
          <Flashlight size={22} color={torch ? "#facc15" : "#ffffff"} />
        </TouchableOpacity>
      </SafeAreaView>

      <View style={styles.overlayBottom}>
        {errorMsg ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        {lastLine ? (
          <View style={styles.resultCard}>
            <Text style={styles.resultLabel}>LAST SCANNED</Text>
            <Text style={styles.resultName}>{lastLine.product.name}</Text>
            <Text style={styles.resultMeta}>
              System: {lastLine.systemQtyMilliAtCount / 1000} {lastLine.product.uom} •
              Diff: {lastLine.deltaMilli / 1000} {lastLine.product.uom}
            </Text>

            <View style={styles.qtyRow}>
              <TouchableOpacity
                style={styles.stepBtn}
                onPress={() =>
                  postCount({
                    productId: lastLine.productId,
                    countedQtyMilli: Math.max(
                      0,
                      lastLine.countedQtyMilli - lastLine.product.qtyStepMilli
                    ),
                    mode: "set",
                  })
                }
              >
                <Minus size={18} color="#0f172a" />
              </TouchableOpacity>
              <TextInput
                style={styles.qtyInput}
                keyboardType="decimal-pad"
                value={customQty}
                onChangeText={setCustomQty}
                onEndEditing={() => {
                  const val = Number(customQty);
                  if (Number.isFinite(val) && val >= 0) {
                    postCount({
                      productId: lastLine.productId,
                      countedQtyMilli: Math.round(val * 1000),
                      mode: "set",
                    });
                  }
                }}
              />
              <TouchableOpacity
                style={styles.stepBtn}
                onPress={() =>
                  postCount({
                    productId: lastLine.productId,
                    incrementQtyMilli: lastLine.product.qtyStepMilli,
                    mode: "add",
                  })
                }
              >
                <Plus size={18} color="#0f172a" />
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View style={styles.promptBox}>
            <Text style={styles.promptText}>
              Point camera at product barcode to count
            </Text>
          </View>
        )}

        {scanned ? (
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={() => {
              setScanned(false);
              setErrorMsg(null);
            }}
          >
            <Text style={styles.primaryBtnText}>Scan Next Item</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  listContainer: { flex: 1, backgroundColor: "#f8fafc" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12, backgroundColor: "#f8fafc" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16 },
  headerTitle: { fontSize: 18, fontWeight: "800", color: "#0f172a" },
  iconBtn: { padding: 8, borderRadius: 10, backgroundColor: "#e2e8f0" },
  title: { fontSize: 20, fontWeight: "800", color: "#0f172a" },
  subtitle: { fontSize: 14, color: "#64748b", textAlign: "center" },
  primaryBtn: { backgroundColor: "#ea580c", borderRadius: 12, paddingVertical: 14, paddingHorizontal: 20, alignItems: "center" },
  primaryBtnText: { color: "#ffffff", fontWeight: "800", fontSize: 15 },
  auditCard: { backgroundColor: "#ffffff", borderRadius: 14, padding: 14, borderWidth: 1, borderColor: "#e2e8f0" },
  auditTitle: { fontSize: 15, fontWeight: "700", color: "#0f172a" },
  auditMeta: { fontSize: 12, color: "#64748b", marginTop: 2 },
  badge: { fontSize: 11, fontWeight: "700", color: "#9a3412", backgroundColor: "#ffedd5", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  emptyText: { textAlign: "center", color: "#94a3b8", marginTop: 32 },
  errorBanner: { backgroundColor: "#fee2e2", padding: 10, borderRadius: 10, marginHorizontal: 16, marginBottom: 8 },
  errorText: { color: "#b91c1c", fontWeight: "700", fontSize: 13 },
  cameraRoot: { flex: 1, backgroundColor: "#000" },
  overlayTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16 },
  camBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center" },
  auditPill: { backgroundColor: "rgba(0,0,0,0.65)", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, maxWidth: "60%" },
  auditPillText: { color: "#ffffff", fontWeight: "700", fontSize: 13 },
  overlayBottom: { position: "absolute", left: 16, right: 16, bottom: 28, gap: 10 },
  resultCard: { backgroundColor: "#ffffff", borderRadius: 16, padding: 14, gap: 6 },
  resultLabel: { fontSize: 10, fontWeight: "800", color: "#16a34a" },
  resultName: { fontSize: 16, fontWeight: "800", color: "#0f172a" },
  resultMeta: { fontSize: 12, color: "#64748b" },
  qtyRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 6 },
  stepBtn: { width: 42, height: 42, borderRadius: 10, backgroundColor: "#f1f5f9", alignItems: "center", justifyContent: "center" },
  qtyInput: { flex: 1, borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 10, paddingVertical: 8, textAlign: "center", fontSize: 18, fontWeight: "800", color: "#0f172a" },
  promptBox: { backgroundColor: "rgba(0,0,0,0.65)", padding: 14, borderRadius: 12, alignItems: "center" },
  promptText: { color: "#ffffff", fontWeight: "700", fontSize: 14 },
});
